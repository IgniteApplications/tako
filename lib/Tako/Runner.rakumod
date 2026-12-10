use Tako::EventLog;
use Tako::State;
use Tako::Plan;
use Tako::Claude;
use Tako::Git;
use Tako::Git :on-path;
use Tako::Worktree;
use Tako::Framework;
use Tako::Usage;
use Tako::Conductor;
use Tako::Rules;
use Tako::Accounts;
use Tako::Projects;
use Tako::Pipelines;
use JSON::Fast;

#| Runs one run, block by block (docs/runner.md). Each step folds the event
#| log, asks Tako::Plan what comes next, writes the event, then acts. No
#| state lives anywhere but in `events.jsonl` and the block files, so a new
#| Runner on the same folder carries on where the log stops.
unit class Tako::Runner;

class X::Tako::Conflict is Exception {
    has $.message;
    has %.extra;                    #= more fields for the 409 body (E21: dirty, conflicts, run)
}

#| A request that cannot be meant as sent (api.md: 400).
class X::Tako::Invalid is Exception {
    has $.message;
}

has IO::Path $.dir  is required;    #= .tako/runs/<id>/
has IO::Path $.project is required; #= the main tree: agent files, .tako/, the run folder (runner.md §12)
has Bool $.worktrees = False;       #= runs this runner starts get a worktree (Server, `tako run`)
has %.graph is required;            #= the stage graph (docs/api.md §4)
has %.contracts;                    #= performer -> { task, verdicts }
has @.claude = 'claude';            #= the command that starts Claude Code
has Real $.no-progress = 600;       #= R5: seconds without a stream line
has @.service-pauses = 30, 120, 300;
has $.max-turns;
has Str $.model = 'sonnet';         #= the model of a stage whose agent file names none
has IO::Path $.home = $*HOME;       #= where ~/.claude/agents and ~/.tako live
has &.sleep = -> $seconds { sleep $seconds };
has &.clock = { DateTime.now };     #= the local time the daily pace is computed at (api.md §32.3)
has Real $.chat-idle = 1800;        #= seconds a chat's process may idle on "your turn"

has Tako::EventLog $.log;
has %!index;
has IO::Handle $!lock;
has $!plugin-noted;
has %!chats;                        # block id -> Tako::Claude::Chat: the processes of open chats
has Lock $!chat-lock = Lock.new;    # a turn's end against Stop (E17)
has $!shell;                        # the Proc::Async of a running `run` block: Stop ends its tree
has Lock $!shell-lock = Lock.new;   # its start against Stop
has Bool $!interrupted = False;     # Tako is stopping under this run (halt): nothing more is written

#| Run folders this process holds the runner lock of. The OS lock on
#| runner.lock keeps other processes out; this keeps out a second Runner
#| object in the same process, which the OS lock would let through.
my %HELD;
my $HELD = Lock.new;

#| Automatic continues per failure class before the human is asked (§5).
my %RETRIES = turn-limit => 1, missing-verdict => 1, service => 3,
              process-died => 1, no-progress => 1, cannot-start => 0;

#| Usage-limit waits in a row for one execution before the human is asked.
my constant LIMIT-WAITS = 3;

#| The tool request texts Tako sends when the user stops a turn.
my constant STOPPED = 'The user pressed Stop in Tako.';

#| `repo` is accepted for `project`: before worktrees they were one.
method new(*%args) {
    my $repo = %args<repo>:delete;
    %args<project> //= $repo;
    nextwith(|%args)
}

#| The tree the home's stages change (runner.md §12): the `path` of
#| `worktree-created`, else the main tree.
method repo(--> IO::Path) { self!tree(Str) }

#| The run's home `worktree-created` event, or Nil for a run in the main tree.
method worktree() { self!wt-event(Str) }

#| The last `worktree-created` of project `h` (a handle; undefined: home),
#| or Nil (api.md §19.11: absent `project` means home). The last: after a
#| merge, E16 starts a new round with a new base (api.md §42.7).
method !wt-event($h) {
    my $k = $h // '';
    $!log.events.first({ .<type> eq 'worktree-created' && (.<project> // '') eq $k }, :end) // Nil
}

#| The round of project `h`'s worktree: how many `worktree-created` it has
#| (api.md §42.7; 1 before any merge).
method !round-of($h --> Int) {
    my $k = $h // '';
    $!log.events.grep({ .<type> eq 'worktree-created' && (.<project> // '') eq $k }).elems
}

#| The main tree of project `h`: the home's, or the path frozen in
#| `run-started.projects` (runner.md §13).
method !main($h --> IO::Path) { $h.defined ?? self!all-projects{$h}.IO !! $!project }

#| The tree the blocks of project `h` change: its worktree, else its main tree.
method !tree($h --> IO::Path) {
    with self!wt-event($h) { .<path>.IO } else { self!main($h) }
}

#| The run's `run-started` event, or {}.
method !started(--> Hash) { ($!log.events.first({ .<type> eq 'run-started' }) // {}).Hash }

#| Where a block works (api.md §19.10): the handle of another project when
#| it is a stage whose performer names one of `run-started.projects`, else
#| undefined (home). Derived from the frozen graph, parameters and projects.
method !where(Str $id) {
    my $node = (%!index{$id} // {})<node>;
    return Str unless $node && $node<kind> eq 'stage';
    my $h = agent-project(performer-name($node, self!started<parameters> // {})) // return Str;
    (self!all-projects{$h}:exists) ?? $h !! Str
}

#| A performer as the log names it: `name`, `handle/name`, a skill, or an
#| agent parameter's value.
sub performer-name(%node, %parameters --> Str) {
    my %perf = %node<performer>;
    return %parameters{%perf<name>} // '' if %perf<kind> eq 'parameter';
    with %perf<project> { "$_/%perf<name>" } else { %perf<name> }
}

#| The handle in front of an agent (`shop-web/qa` gives `shop-web`), or undefined.
sub agent-project(Str $name --> Str) {
    $name.starts-with('/') || !$name.contains('/') ?? Str !! $name.split('/', 2)[0]
}

#| Every project handle a pipeline names (api.md §19.11): its stages'
#| prefixed performers and the prefixed values of its agent parameters.
sub named-handles(%graph, %parameters --> List) is export {
    my @out;
    my sub walk(@blocks) {
        for @blocks -> $b {
            if $b<kind> eq 'stage' {
                with agent-project(performer-name($b, %parameters)) { @out.push: $_ }
            }
            walk(($b<children> // []).list);
        }
    }
    walk((%graph<blocks> // []).list);
    for (%graph<parameters> // []).list.grep({ (.<kind> // '') eq 'agent' }) -> $p {
        with agent-project(%parameters{$p<name>} // '') { @out.push: $_ }
    }
    @out.unique.sort.List
}

#| A project's name in a heading (api.md §19.10): its handle, the home's folder name.
method !repo-name($h --> Str) { $h // $!project.basename }

submethod TWEAK {
    $!dir.add('blocks').mkdir;
    $!log = Tako::EventLog.new(path => $!dir.add('events.jsonl'));
    %!index = graph-index(%!graph);
    self!index-conductor if conducted($!log.events);
}

#| A run Claude conducts (api.md §34.4) has one block to run, its chat
#| `conductor`; the pipeline's graph stays for the fold and the prompt.
method !index-conductor() { %!index{CONDUCTOR} = { node => conductor-node(), parent => Nil } }

method !conducted(--> Bool) { %!index{CONDUCTOR}:exists }

#| The graph the planner walks: the pipeline's, or for a conducted run
#| only `conductor` (its blocks are the model's to run, never Tako's).
method !plan-graph(--> Hash) {
    self!conducted ?? %( |%!graph, blocks => [conductor-node(),] ) !! %!graph
}

#| R6: `.tako/.gitignore` holds `runs/` and `tmp/`, so git, and therefore every stage
#| diff and the base of a worktree, ignores the run folders, while `.tako/agents.tako` and the
#| repository's templates stay committable. What an earlier Tako wrote is replaced; any other
#| content is the human's and is kept. Worktrees live outside the project (runner.md §12): the
#| `worktrees/` line an earlier Tako wrote goes, unless runs made before still have their
#| worktrees in `.tako/worktrees/` (a snapshot would take those in as gitlinks).
sub ignore-runs(IO::Path $repo) is export {
    my $file = $repo.add('.tako/.gitignore');
    $file.parent.mkdir;
    # tmp/: where `tako import` builds run folders before renaming them.
    # (A Tako of 2026-11-26 also wrote plans/; plans now live in the run folder.)
    # Worktrees live in ~/.tako/worktrees/ now (runner.md §12); `worktrees/`
    # stays only while runs made before still have theirs in .tako/worktrees/,
    # which a snapshot would otherwise take in as gitlinks.
    my $text = $file.e ?? $file.slurp !! Str;
    my $legacy = so (try $repo.add('.tako/worktrees').dir.grep(*.d).elems);
    $file.spurt("runs/\ntmp/\n")
        if !$text.defined || $text eq "*\n" | "runs/\n" | "runs/\ntmp/\nplans/\n"
        || ($text eq "runs/\ntmp/\nworktrees/\n" && !$legacy);
}

#| Makes .tako/runs/<date>-<template>-<slug>/ with a frozen copy of the
#| run file, and the ignore of R6.
sub new-run-dir(IO::Path :$repo!, Str :$template!, Str :$slug!,
                Str :$run-tako! --> IO::Path) is export {
    my $tako = $repo.add('.tako');
    $tako.add('runs').mkdir;
    ignore-runs($repo);
    my $base = "{Date.today}-$template-$slug";
    my $dir = $tako.add("runs/$base");
    my $n = 1;
    $dir = $tako.add("runs/$base-{++$n}") while $dir.e;
    $dir.mkdir;
    $dir.add('run.tako').spurt($run-tako);
    $dir
}

method state(--> Hash) { fold(%!graph, $!log.events) }

#| One runner per run: an exclusive, non-blocking lock on
#| `<run>/runner.lock`, taken by the first command that writes (start,
#| recover, answer, run, step) and held until `release` or the end of the
#| process. A separate file, so readers of events.jsonl are never blocked
#| (Windows locks are mandatory). Reading the state needs no lock.
method !lock() {
    return if $!lock;
    my $path = $!dir.add('runner.lock').absolute;
    my $refused = "Another Tako runner is already running {$!dir}. "
                ~ "Only one runner may run a run at a time.";
    $HELD.protect: {
        die X::Tako::Conflict.new(message => $refused) if %HELD{$path};
        my $fh = $path.IO.open(:a);
        unless so $fh.lock(:non-blocking) {   # `so` handles the Failure a held lock gives (no DESTROY warning)
            $fh.close;
            die X::Tako::Conflict.new(message => $refused);
        }
        %HELD{$path} = True;
        $!lock = $fh;
    }
}

#| Gives up the runner lock, so another runner may take the run.
method release() {
    return unless $!lock;
    $HELD.protect: {
        %HELD{$!dir.add('runner.lock').absolute}:delete;
        $!lock.unlock;
        $!lock.close;
        $!lock = IO::Handle;
    }
}

#| Writes one event. While the run is stopped (the one rule of runner.md
#| §4: the last `run-stopped` after the last `run-rewound`) only worktree
#| events are written (runner.md §4, §12): a chat turn ended by Stop must
#| not write its end. Returns {} then. `run-rewound` (E54) is written by
#| `rerun` itself, under the runner lock.
method !emit(*%fields --> Hash) {
    return {} if $!interrupted;
    return {} if !%fields<type>.starts-with('worktree-')
                 && (run-ending($!log.events) // '') eq 'stopped';
    $!log.append(%fields)
}

# --- Commands -----------------------------------------------------------------

#| Why E11's or E4's `stages` cannot be frozen for GRAPH, or Nil (api.md
#| §24.2): an object keyed by stage block ids (`fix/review` inside a
#| `use`), each value an object of `model`, `effort` and/or `account`
#| (model-problem, effort-problem, an account id, api.md §45.2). Whether
#| the account is set up is the caller's check. A switched-off stage is
#| allowed; it never runs.
sub stages-problem(%graph, $stages --> Str) is export {
    return 'stages must be an object of stage blocks, like {"fix": {"model": "opus", "effort": "high"}}.'
        unless $stages ~~ Associative;
    my %index = graph-index(%graph);
    my $name = %graph<pipeline> // 'this pipeline';
    my %what = gate => 'a gate', run => 'a run block', loop => 'a loop', parallel => 'a parallel',
               use => 'a use';
    for $stages.keys.sort -> $id {
        my $kind = (%index{$id} // {})<node><kind>;
        return "stages: \"$id\" is not a block of $name." without $kind;
        return "stages: \"$id\" is not a stage of $name (it is {%what{$kind} // $kind})." if $kind ne 'stage';
        my $v = $stages{$id};
        return "stages: $id: give model and/or effort (or account), like \{\"model\": \"opus\"\}."
            unless $v ~~ Associative && $v.elems;
        with $v.keys.sort.first(* ∉ <model effort account>) {
            return "stages: $id: \"$_\" is not a field; give model and/or effort (or account).";
        }
        if $v<account>:exists {
            return "stages: $id: account: the id of an account, like \"private\"." unless account-id-ok($v<account>);
        }
        if $v<model>:exists { with model-problem($v<model>) { return "stages: $id: $_" } }
        if $v<effort>:exists { with effort-problem($v<effort>) { return "stages: $id: $_" } }
    }
    Nil
}

#| Why a chat's per-turn `model` and `effort` (E5, E16; api.md §24.2)
#| cannot be used, or Nil. `asked` holds the keys that were sent.
sub choice-problem(%asked --> Str) is export {
    if %asked<model>:exists { with model-problem(%asked<model>) { return $_ } }
    if %asked<effort>:exists { with effort-problem(%asked<effort>) { return $_ } }
    Nil
}

#| api.md §34.4: run-level `model` and `effort` are for a conducted run only.
our constant SESSION-CHOICE-ONLY is export
    = 'model and effort are for a run Claude conducts; when Tako conducts, use stages.';

#| Why `tako run` cannot start a run, or Nil (api.md §34.4): Claude
#| conducts from the UI only, and Tako never conducts in its place.
sub start-refusal(Str $conductor --> Str) is export {
    $conductor eq 'session' ?? 'Claude conducts from the UI only (`tako serve`).' !! Nil
}

#| api.md §45.2: the refusal of `stages.<block>.account` in a conducted run.
our constant ONE-ACCOUNT is export = 'A run conducted by Claude runs in one session, so on one account.';

#| Dies unless ID is an account of the registry (api.md §45.7): a 400 for
#| an unknown id, a 409 for a broken file.
method !check-account($id) {
    die X::Tako::Invalid.new(message => 'account: the id of an account, like "private".') unless $id ~~ Str;
    my %reg = read-accounts(:$!home);
    die X::Tako::Conflict.new(message => %reg<problem>) if %reg<problem> && $id ne 'default';
    die X::Tako::Invalid.new(message => no-account($id)) unless find-account(%reg, $id) || $id eq 'default';
}

#| The run's account (api.md §45.2 row 4): `run-started.account.id`; a run
#| from before ran on `default`.
method !run-account(--> Str) { (self!started<account> // {})<id> // 'default' }

#| The account a new execution of block ID uses (api.md §45.2 rows 3, 4):
#| this run's `stages` choice for it, else the run's.
method !stage-account(Str $id --> Str) {
    my $s = (self!started<stages> // {}){$id};
    $s ~~ Associative && $s<account> ~~ Str ?? $s<account> !! self!run-account
}

#| The account of block ID's current execution or chat turn (api.md §45.2
#| rows 2 to 4): its last launch event's, else as a new execution would.
method !block-account(Str $id --> Str) {
    (self.state<blocks>{$id} // {})<account> // self!stage-account($id)
}

#| Why the runner refuses an answer to `block`, or Nil (api.md §10.3):
#| while a chat turn works (or waits on a tool), no other block of the run
#| starts or continues; a chat on "your turn" blocks nothing. A chat's next
#| message waits until no other block of the run is working.
method refusal(Str $block, Str $choice? --> Str) {
    my %s = self.state;
    with %s<chat-working> {
        return "Wait for Claude's turn in $_ to end, or press Stop." if $_ ne $block;
    }
    if ($choice // '') eq 'answer' && %s<blocks>{$block}<chat> {
        with %s<blocks>.keys.sort.first({
            $_ ne $block && %s<blocks>{$_}<state> eq 'running' && %!index{$_}<node><kind> eq any <stage run>
        }) { return "Wait for block $_ to finish before you send." }
    }
    Nil
}

#| Writes `run-started` and the `block-skipped` of switched-off blocks.
#| A run that gets a worktree (runner.md §12) then gets `worktree-created`
#| and its worktree; its base is made first (objects only), so a project
#| where it cannot be made refuses the start with nothing written.
#| `framework` is the run's framework as Tako::Framework lists it (api.md
#| §12.3): its prompt is copied to `framework.md` first (write first), then
#| `run-started` carries the frozen object. Without one the run is `legacy`.
#| `projects` (handle -> main tree path, api.md §19.3): the other projects
#| a chat works in; `append.md` (the framework's prompt, then one section
#| per project) is written first, then `run-started` names both.
#| `budget` (api.md §23.4): `{five_hour, cost}`, frozen in `run-started`.
#| `stages` (api.md §24.2): block id -> `{model, effort}`, checked
#| (stages-problem) and frozen in `run-started`, never in run.tako.
#| `ticket` (api.md §26.5, §28.1): `{tracker, id, url, title?, state?}`, frozen in `run-started`.
#| `daily-budget` False (api.md §32.5): the run skips the daily check;
#| `run-started` carries `daily_budget: false`.
#| `schedule` (api.md §44.5): `{id, when}` of the schedule that fired the
#| run (only E79 passes one), frozen in `run-started`.
#| `account` (api.md §45.2): the id chosen at New run or Start, else the
#| pipeline's saved account, the project's, then `default`; frozen in
#| `run-started.account` as `{id, from}`, always. An id that is not set
#| up refuses the start with nothing written.
#| `handles` (handle -> path, or a list for a shared folder name, as
#| Tako::Projects::handle-paths gives them, api.md §19.9): each handle the
#| pipeline names is resolved there; one of another project is frozen in
#| `run-started.projects` with the chat's, the home's own means home, an
#| unknown one refuses the start with nothing written.
method start(:%parameters, :@skip is copy, Str :$conductor = 'tako', :%framework, :%projects, :%handles,
             :%budget, :%stages, :%ticket, Bool :$daily-budget = True, :%session-choice, :%schedule,
             :$account --> Hash) {
    my $session = $conductor eq 'session';
    # api.md §45.2: every stage of a conducted run is in one session.
    die X::Tako::Invalid.new(message => ONE-ACCOUNT)
        if $session && %stages.values.first({ $_ ~~ Associative && ($_<account>:exists) });
    if %session-choice {
        die X::Tako::Invalid.new(message => SESSION-CHOICE-ONLY) unless $session;
        with choice-problem(%session-choice) { die X::Tako::Invalid.new(message => $_) }
    }
    if $session {
        # api.md §34.4: optional interactive stages are switched off; you talk to the conductor.
        @skip = (|@skip, |conductor-skips(%!graph)).unique;
        with conductor-problem(%!graph, @skip, :%stages, :%budget) { die X::Tako::Invalid.new(message => $_) }
    }
    if %budget { with budget-problem(%budget) { die X::Tako::Invalid.new(message => $_) } }
    if %stages { with stages-problem(%!graph, %stages) { die X::Tako::Invalid.new(message => $_) } }
    self!check-account($account) with $account;
    self!check-account($_) for %stages.values.grep(Associative).map(*<account>).grep(Str);
    # api.md §45.2: an unreadable projects.json is never "no saved account".
    with projects-problem(:$!home) { die X::Tako::Conflict.new(message => $_) }
    my %account = resolve-account(given => $account, pipeline => pipeline-account($!project.Str, %!graph<pipeline> // '', :$!home),
                                  project => project-account($!project.Str, :$!home));
    self!lock;
    # A ready run's log may hold events that start nothing (api.md §17.1, §27.1).
    die X::Tako::Conflict.new(message => 'Run is already running.')
        if $!log.events.first(&moves-run);
    my %others;
    for named-handles(%!graph, %parameters) -> $h {
        my $path = %handles{$h};
        die X::Tako::Invalid.new(message => "\"$h\" is no project Tako knows — add it (New run → Add project…) "
                                          ~ "or check the spelling.") unless $path ~~ Str;
        %others{$h} = $path unless same-path($path.IO, $!project);
    }
    my %base;
    if self!wants-worktree {
        ignore-runs($!project);
        %base = (try make-base($!project, $!dir.basename))
            // die X::Tako::Conflict.new(message => "Cannot make the run's worktree in {$!project}: "
                                                   ~ $!.message.trim);
    }
    my %frozen;
    if %framework {
        %frozen = (try freeze-framework(%framework, $!dir))
            // die X::Tako::Invalid.new(message => $!.message);
    }
    if %projects {
        my @parts = %projects.sort(*.key).map({ repo-line(.key, .value) });
        @parts.unshift: $!dir.add($_).slurp with %frozen<prompt_file>;
        $!dir.add('append.md').spurt(@parts.map(*.trim-trailing).join("\n\n") ~ "\n");
    }
    my %all = |%others, |%projects;
    # api.md §34.4 step 1: conductor.md is on disk before `run-started` names it.
    my %prompt;
    if $session {
        my $file = $!dir.add('conductor.md');
        $file.spurt(conductor-prompt(%!graph, %parameters, @skip, run => $!dir.basename,
            worktree => (%base ?? worktree-path($!project, $!dir.basename, :$!home) !! $!project).absolute,
            :%!contracts, :%ticket));
        %prompt = prompt-record($file);
    }
    # api.md §40.4: the switches and the configured rules, frozen for every process of the run.
    my %rules = freeze-rules(main => $!project, :$!home, performers => self!rule-performers(%parameters, %all));
    my %e = self!emit(type => 'run-started', pipeline => %!graph<pipeline>,
                      :%parameters, skipped => @skip.Array, :$conductor,
                      |(conductor_prompt => %prompt if %prompt), |%session-choice,
                      |(framework => %frozen if %frozen), |(budget => %budget if %budget),
                      |(stages => %stages if %stages), |(ticket => %ticket if %ticket),
                      |(schedule => %schedule if %schedule),
                      |(daily_budget => False unless $daily-budget),
                      |(projects => %all if %all), |(append_file => 'append.md' if %projects), :%rules, :%account);
    self!copy-priority;
    self!emit(type => 'block-skipped', block => $_, reason => 'switched off') for @skip;
    if %base { self!create-worktree(%base); self!ensure-tree }
    self!index-conductor if %prompt;
    %e
}

#| The stages' agents for the rules record (api.md §40.4): per stage its
#| id, agent, the main folder its file is looked up in, and whether R2
#| makes it read-only (inside a `parallel`).
method !rule-performers(%parameters, %projects --> List) {
    %!index.keys.sort.map(-> $id {
        my %node = %!index{$id}<node>;
        next unless %node<kind> eq 'stage';
        my $name = performer-name(%node, %parameters);
        my $h = agent-project($name);
        %( :$id, agent => $h.defined ?? $name.substr($h.chars + 1) !! $name,
           repo => $h.defined && (%projects{$h}:exists) ?? %projects{$h}.IO !! $!project,
           read-only => so ancestors(%!index, $id).grep({ %!index{$_}<node><kind> eq 'parallel' }) )
    }).List
}

#| The keys the run's frozen `rules` add to every Claude process's
#| `--settings` (api.md §40.1 to §40.3); none for a run without `rules`.
#| The `InstructionsLoaded` hook writes to the run folder in the main tree.
method !rule-settings(--> Hash) {
    rule-settings(self!started<rules>, instructions => $!dir.add('instructions.jsonl'))
}

method !wants-worktree(--> Bool) { $!worktrees && wants-worktree(%!graph) }

sub same-path(IO::Path $a, IO::Path $b --> Bool) {
    ((try $a.resolve.absolute) // $a.absolute) eq ((try $b.resolve.absolute) // $b.absolute)
}

#| E31 (api.md §17.4): `run-archived`, or `run-restored` with `restore`.
#| The server has checked the run may go; neither changes its state, so
#| they are written after `run-stopped` too (not through `emit`).
method archive(Bool :$restore --> Hash) {
    self!lock;
    $!log.append(%( type => $restore ?? 'run-restored' !! 'run-archived' ))
}

#| E41 (api.md §26.6): `run-ticket`, the ticket or Nil (unpinned). It
#| changes no state, so it is written after `run-stopped` too, as E31's.
method ticket($ticket --> Hash) {
    self!lock;
    $!log.append(%( type => 'run-ticket', ticket => $ticket ~~ Associative ?? $ticket.Hash !! Any ))
}

#| E42 (api.md §27.2): `run-renamed`, the name or Nil (back to the
#| default). It changes no state, so it is written after `run-stopped`
#| too, as E31's and E41's.
method rename($name --> Hash) {
    self!lock;
    $!log.append(%( type => 'run-renamed', name => $name ~~ Str ?? $name !! Any ))
}

#| E71 (api.md §42.4): `run-status`, the status id (or Nil to clear it)
#| with its label and `end` as the server read them from the list in
#| force, and the note. It changes no state, so it is written after
#| `run-stopped` too, as E31's, E41's and E42's.
method status($status, :$label, :$end, :$note --> Hash) {
    self!lock;
    $!log.append(%( type => 'run-status', status => $status ~~ Str ?? $status !! Any,
                    label => $status ~~ Str ?? $label !! Any, end => $status ~~ Str ?? so($end) !! False,
                    note => $status ~~ Str && $note ~~ Str ?? $note !! Any ))
}

#| E86 (api.md §48.4): `run-priority`, the level or Nil (none). It
#| changes no state, so it is written after `run-stopped` too, as E71's.
method priority($priority --> Hash) {
    self!lock;
    $!log.append(%( type => 'run-priority', priority => $priority ~~ Str ?? $priority !! Any ))
}

#| E87 (api.md §48.4): one `run-todo`, its fields as Tako::Pipelines
#| `todo-change` made them (the server checked them against the fold). As
#| E71's, written after `run-stopped` too.
method todo(%fields --> Hash) {
    self!lock;
    $!log.append(%( type => 'run-todo', |%fields ))
}

#| api.md §48.3: right after `run-started`, the pipeline's priority from
#| ~/.tako/pipelines.json, once, as `from: "pipeline"`; only when the
#| pipeline has one and the log has no `run-priority` yet (a ready run set
#| by hand keeps its own). A broken file never stops the start.
method !copy-priority(--> Nil) {
    return if $!log.events.first(*<type> eq 'run-priority');
    my $real = (try $!project.resolve) // $!project;
    my $level = pipeline-priority(project-id($real.Str), %!graph<pipeline> // '', :$!home) // return;
    $!log.append(%( type => 'run-priority', priority => $level, from => 'pipeline' ));
}

#| Steps 3 to 5 of "Making it" (runner.md §12): plan the setup, write
#| `worktree-created`, then `git worktree add` and the setup. A failure of
#| those two writes nothing: the block that needs the tree fails with
#| `cannot-start` (ensure-tree).
#| `h`: the project (api.md §19.10), undefined for home.
method !create-worktree(%base, $h?) {
    my $id = $!dir.basename;
    my $main = self!main($h);
    my $path = worktree-path($main, $id, :$!home);
    my @notes;
    my @setup = plan-setup($main, wt-parent => $path.parent, :@notes);
    self!emit(type => 'worktree-created', |(project => $_ with $h), path => $path.absolute,
              branch => worktree-branch($id), base => %base<base>, head => %base<head> // Any,
              setup => @setup.Array, |(setup_notes => @notes.Array if @notes));
}

#| Before every stage and `run` block (runner.md §12): the run's tree must
#| exist and be set up. Its folder is made again when gone. Nil, or why it
#| cannot be made. A run that should have a worktree but has none (Tako
#| stopped between `run-started` and `worktree-created`) gets it here.
#| Another project's (`h`, api.md §19.10) is made lazily here, right
#| before its first block: base, `worktree-created` with `project`, `git
#| worktree add`, the setup from its main tree. A `tako/<id>` branch that
#| is not this run's refuses it.
method !ensure-tree($h? --> Str) {
    my $main = self!main($h);
    my $w = self!wt-event($h);
    without $w {
        my $id = $!dir.basename;
        if $h.defined {
            return "Branch {worktree-branch($id)} already exists in $h" if branch-at($main, worktree-branch($id));
            ignore-runs($main);
            my %base = (try make-base($main, $id))
                // return "Cannot make the run's worktree in $h: {$!.message.trim}";
            self!create-worktree(%base, $h);
        }
        else {
            return Nil unless self!wants-worktree && !worked-in-main($!log.events);
            ignore-runs($!project);
            my %base = (try make-base($!project, $id))
                // return "Cannot make the run's worktree: {$!.message.trim}";
            self!create-worktree(%base);
        }
        $w = self!wt-event($h) // return Nil;
    }
    my $path = $w<path>.IO;
    my $why = (try add-worktree($main, $path, $w<branch>, $w<base>))
           // ($! ?? $!.message !! Nil);
    $why //= (try run-setup($main, $path, ($w<setup> // []).list)) // ($! ?? $!.message !! Nil);
    $why // Nil
}

#| Whether a Claude process or command of the run did work in the main
#| tree: a run started before worktrees (2026-11-26) stays there. Only a
#| block that never got going (`cannot-start`, a gate) leaves it free.
sub worked-in-main(@events --> Bool) {
    so @events.first({
        .<type> eq 'block-finished'
        || (.<type> eq 'block-failed' && (.<class> // '') ne 'cannot-start')
        || (.<type> eq 'block-waiting' && (.<reason> // '') ne any <failure gate>)
    })
}

#| Where a chat's plans go: `<working tree>/.tako/runs/<id>/plans`, inside
#| the cwd as Claude Code requires (V13). In a worktree they are copied to
#| the run folder before the worktree is removed.
method !plans-dir($h? --> IO::Path) { self!tree($h).add(".tako/runs/{$!dir.basename}/plans") }

#| In a worktree: the read-only rule that lets a stage or chat read the
#| run's attachments in the main tree (V14). Not `--add-dir`: under
#| acceptEdits that would let it write there too. Empty in the main tree.
method !read-rule($h? --> Hash) {
    return {} unless self!wt-event($h);
    my $dir = $!dir.add('attachments').absolute.subst('\\', '/', :g);
    %( permissions => { allow => ["Read(/{$dir.starts-with('/') ?? '' !! '/'}$dir/**)"] } )
}

#| The framework flags of every Claude process of this run, from the
#| frozen `framework` of `run-started`, never the live files (runner.md
#| §7); `legacy` without one.
#| A run with other projects passes its frozen `append.md` instead of
#| `framework.md` (api.md §19.4).
method !framework-flags(--> Hash) {
    my $started = $!log.events.first({ .<type> eq 'run-started' }) // {};
    my %f = framework-flags($started<framework>, run-dir => $!dir, :$!home);
    %f<prompt-file> = $!dir.add($_).absolute with $started<append_file>;
    %f
}

#| The other projects of the run (handle -> path), frozen in `run-started`.
method !all-projects(--> Hash) {
    my $p = self!started<projects>;
    $p ~~ Associative ?? $p.Hash !! {}
}

#| The projects a phase 1 chat holds in their main trees (api.md §19.4): the
#| run's other projects when it has an `append.md`, else none (phase 2:
#| those projects' stages work in their own worktrees).
method !projects(--> Hash) { self!started<append_file> ?? self!all-projects !! {} }

#| Why no Claude process of the run may start now, or Nil: the frozen
#| prompt is gone (the CLI would exit 1 before any stream line, V16).
sub framework-missing(%flags --> Str) {
    with %flags<prompt-file> { return 'framework.md is missing from the run folder' unless .IO.f }
    Nil
}

#| Tako's user plugin when the framework loads the user's skills: `dir`
#| and maybe `note`; `error` when it cannot be made (`$!` does not leave
#| this method); `skip` when the framework needs none.
method !plugin(%flags --> Hash) {
    return %( skip => True ) unless %flags<skills>;
    (try user-plugin(:$!home))
        // %( error => "Cannot make Tako's user plugin in {$!home.add('.tako')}: {$!.message}" )
}

#| A snapshot of the run's tree, its linked folders left out.
method !snap($h? --> Str) {
    snapshot(self!tree($h), exclude => linked-paths(((self!wt-event($h) // {})<setup> // []).list))
}

#| A snapshot of each other project's main tree (api.md §19.6): handle ->
#| tree; a tree that cannot be read is left out, as `tree` is.
method !snaps(--> Hash) {
    my %out;
    for self!projects.kv -> $handle, $path { %out{$handle} = $_ with try snapshot($path.IO) }
    %out
}

#| One diff file per other project between `before` and `after` (handle
#| -> tree), `<block>.<exec>.<prefix><handle>.diff`; handle -> its files.
method !project-diffs(Str $id, $exec, %before, %after, Str :$prefix = '' --> Hash) {
    my %files;
    for self!projects.sort(*.key) -> (:key($handle), :value($path)) {
        my $file = self!file($id, $exec, "$prefix$handle.diff");
        with %before{$handle} -> $b {
            with %after{$handle} -> $a {
                with try tree-diff($path.IO, $b, $a) -> %d {
                    $file.spurt(%d<diff>);
                    %files{$handle} = %d<files>.Array;
                    next;
                }
            }
            $file.spurt("Diff unavailable: the tree of $handle recorded at the start ($b) could not be "
                        ~ "compared{$! ?? ": {$!.message.trim}" !! ''}\n") unless $prefix;
        }
    }
    %files
}

#| On a restart (§6): for a run that is neither finished nor stopped, write
#| `recovered` with what it found, then end any orphaned Claude process of a
#| running block (write first). Running blocks are then continued as
#| "process died" by `run`. Where processes cannot be listed (Windows, or
#| `ps` fails) a running stage's process is `unknown`: continuing could put
#| two writers on one session, so it waits for the human instead.
method recover(--> Hash) {
    self!lock;
    my %s = self.state;
    return Hash unless %s<run> eq any <running waiting paused>;
    my (@found, @orphans, @unknown, %lost);
    for %s<blocks>.kv -> $id, $b {
        next unless $b<state> eq any <running waiting>;
        next if is-container(%!index{$id}<node>) && !$b<wait>;
        my %f = block => $id, state => $b<state>;
        %f<exec> = $b<exec> if $b<exec>;
        my $tool-wait = $b<wait> && ($b<wait><reason> // '') eq 'tool';
        # A chat never continues by itself (§6): working or asking for a
        # tool, it gets a turn wait below; its process is ended in every state.
        %lost{$id} = $tool-wait ?? $b<wait> !! {} if $b<chat> && ($b<state> eq 'running' || $tool-wait);
        if $b<session> && ($b<state> eq 'running' || $b<chat>) {
            my $pids = session-processes($b<session>, @!claude.tail.IO.basename);
            if $pids.defined {
                %f<process> = $pids ?? 'alive' !! 'gone' if $b<state> eq 'running';
                @orphans.append: $pids.list;
            }
            elsif $b<state> eq 'running' {
                %f<process> = 'unknown';
                @unknown.push: $id unless $b<chat>;
                %lost{$id}<unknown> = True if $b<chat>;
            }
        }
        @found.push: %f;
    }
    my $action = 'running blocks continue as process-died; waiting blocks wait again';
    $action = 'running blocks whose process cannot be checked wait for the human; '
            ~ 'other running blocks continue as process-died; waiting blocks wait again' if @unknown;
    my %e = self!emit(type => 'recovered', found => @found.sort(*<block>).Array, :$action);
    end-processes(@orphans);
    for %lost.keys.sort -> $id {
        my $b = %s<blocks>{$id};
        my %w = %lost{$id};
        my $what = %w<tool>
            ?? "asked to {%w<tool> eq 'Bash' && %w<input><command> ?? "run `{%w<input><command>}`" !! "use {%w<tool>}"}. "
               ~ "That request was not run."
            !! "was working on turn {$b<turn> // 1}. Its work so far is kept.";
        my $who = %w<subagent_type> // 'Claude';      # api.md §25.4: the subagent that asked
        my $text = "Tako restarted while $who $what Send a message to go on.";
        # A question's answer can be the next message: say what it asked.
        $text = "Tako restarted while $who asked you: {questions-line(%w<input>)}. Answer in your next message."
            if (%w<tool> // '') eq 'AskUserQuestion' && question-texts(%w<input>);
        $text ~= " Its Claude process (session $b<session>) cannot be checked on this system and may "
              ~ "still be running; end it before you send." if %w<unknown>;
        self!end-turn($id, $b<exec>, :$text);
    }
    for @unknown.sort -> $id {
        my $b = %s<blocks>{$id};
        my $detail = 'Tako stopped while the block was running. Its Claude process '
                   ~ "(session $b<session>) cannot be checked on this system and may still "
                   ~ 'be running; end it before you try again.';
        self!emit(type => 'block-failed', block => $id, exec => $b<exec>,
                  class => 'process-died', :$detail);
        self!ask-human($id, $b<exec>, $detail);
    }
    %e
}

#| Answers a waiting block (docs/api.md E5). Dies with X::Tako::Conflict
#| when that wait is no longer open or the choice is not offered, and with
#| X::Tako::Invalid when a chat's fields do not fit the answer (§10.3).
#| `files` (`{name, type, bytes}`) are saved in attachments/ after every
#| check and before the event that names them. `asked`: the `model` and
#| `effort` keys the body sent (api.md §24.2), only with a chat's message.
method answer(Int :$waiting!, Str :$choice!, Str :$text, :@files, Str :$mode,
              Str :$verdict, :$answers, :%asked --> Hash) {
    self!lock;
    my %s = self.state;
    die X::Tako::Conflict.new(message => "Run is %s<run>; nothing can be answered.")
        if %s<run> eq any <finished stopped>;
    my $id = %s<blocks>.keys.first({
        my $b = %s<blocks>{$_};
        $b<wait> && $b<wait><seq> == $waiting && !$b<answer>
    }) // die X::Tako::Conflict.new(message => "Wait $waiting is no longer open.");
    my $wait = %s<blocks>{$id}<wait>;
    with self.refusal($id, $choice) { die X::Tako::Conflict.new(message => $_) }
    die X::Tako::Conflict.new(message => "Choice $choice is not offered.")
        unless $choice ∈ $wait<choices>.list;
    die X::Tako::Conflict.new(message => 'An answer needs text.')
        if $choice eq 'answer' && !($text && $text.trim) && !@files;
    my &invalid = { die X::Tako::Invalid.new(message => $_) };
    invalid("mode must be one of: {@CHAT-MODES.join(', ')}.") if $mode.defined && $mode ∉ @CHAT-MODES;
    invalid('Attachments go only with a message in a chat.')
        if @files && !($choice eq 'answer' && ($wait<reason> // '') eq 'turn');
    invalid('model and effort go with a message: choice answer on a turn wait, or E16.')
        if %asked && !($choice eq 'answer' && ($wait<reason> // '') eq 'turn');
    with choice-problem(%asked) { invalid($_) }
    self!check-account(%asked<account>) if %asked<account>:exists;
    invalid('This wait asks for no verdict.')
        if $verdict.defined && !($choice eq 'accept' && $wait<verdicts>);
    my $question = ($wait<reason> // '') eq 'tool' && ($wait<tool> // '') eq 'AskUserQuestion';
    invalid('answers go only with allow on a question (AskUserQuestion).')
        if $answers.defined && !($question && $choice eq 'allow');
    if $question && $choice eq 'allow' {
        with answers-problem($wait<input>, $answers) { invalid($_) }
    }
    if $choice eq 'accept' && $wait<verdicts> {
        my @v = $wait<verdicts>.list;
        invalid("Done needs a verdict: one of {@v.join(', ')}.") without $verdict;
        invalid("verdict must be one of: {@v.join(', ')}.") unless $verdict ∈ @v;
    }
    my %e = type => 'human-answered', block => $id, :$waiting, :$choice;
    %e<exec> = $_ with $wait<exec>;
    %e<text> = $text if $text.defined && $text.chars;
    %e<mode> = $mode if $mode.defined;
    # api.md §24.3: as sent; an effort sent as null is kept as null.
    %e{$_} = %asked{$_} for <model effort account>.grep({ %asked{$_}:exists });
    %e<verdict> = $verdict if $verdict.defined && $choice eq 'accept';
    %e<answers> = $answers if $answers.defined;
    %e<attachments> = save-attachments($!dir, @files).Array if @files;
    self!emit(|%e)
}

#| Pause, resume and stop (docs/api.md E6 to E8): one event, then act.
#| Die with X::Tako::Conflict when the run is not in a state that allows
#| the command. Pause lets running blocks finish, their automatic retries
#| included (runner.md §4); no new block starts. Stop is final: it writes
#| `run-stopped`, then ends the Claude processes of running stages (POSIX;
#| on Windows they cannot be found and are left running), and `run` writes
#| nothing more for the run.
method pause(--> Hash)  {
    # api.md §34.8: no block is left to hold back in a run Claude conducts.
    die X::Tako::Conflict.new(message => 'Claude conducts this run: answer it, or press Stop.') if self!conducted;
    self!control('pause',  'run-paused',  <running waiting>)
}

#| E7 (api.md §23.4): `budget`, when given, is the new budget (a Hash) or
#| none (Nil, JSON null); `run-resumed` carries it. A run paused at its
#| budget needs one of the two (it would pause again at the next stage), and
#| a new budget the run has reached already is refused. `daily_budget`
#| (api.md §32.6), when given, is a Bool `run-resumed` carries (False: the
#| run skips the daily check to its end); a run paused at the daily budget
#| resumes without it only when the week is no longer ahead in `pause` mode.
method resume(*%o --> Hash) {
    self!lock;
    my %s = self.state;
    die X::Tako::Conflict.new(message => "Run is %s<run>; resume needs a run that is paused.")
        unless %s<run> eq 'paused';
    my %e = type => 'run-resumed';
    if %o<budget>:exists {
        my $b = %o<budget>;
        if $b ~~ Associative && $b {
            with budget-problem($b) { die X::Tako::Invalid.new(message => $_) }
            with self!reached-already($b, %s) { die X::Tako::Conflict.new(message => $_) }
            %e<budget> = $b.Hash;
        }
        else { %e<budget> = Any }
    }
    elsif (%s<pause><reason> // '') eq 'budget' {
        die X::Tako::Conflict.new(message => "This run paused at its budget ({reached-words(%s<pause>)}). "
                                           ~ 'Raise the budget, or resume without one.');
    }
    if %o<daily_budget>:exists {
        die X::Tako::Invalid.new(message => 'daily_budget: false goes on anyway, e.g. {"daily_budget": false}.')
            unless %o<daily_budget> ~~ Bool;
        %e<daily_budget> = %o<daily_budget>;
    }
    # Anything but `daily_budget: false` keeps the check: resuming while
    # still ahead would only pause again at the next stage (churn).
    if (%s<pause><reason> // '') eq 'daily-budget' && (%o<daily_budget> // True) {
        my $account = %s<pause><account> // self!run-account;
        with self!daily-ahead(read-usage(:$!home, :$account), $account) -> %d {
            die X::Tako::Conflict.new(message => "{ahead-words(%d<reading>, %d<pace>)} It resumes on its own "
                                               ~ "{when-words(pace-resumes(%d<pace>), &!clock())}, or go on anyway.");
        }
    }
    self!emit(|%e)
}

#| api.md §23.4 (#2): the server's resume after the 5-hour reset. Writes
#| `run-resumed` with `reason: "window reset"` (budget unchanged; `"new
#| day"` after a daily-budget pause, §32.5) only while
#| the run is still paused by the `run-paused` of seq `seq` and that pause
#| resumes by itself; a Stop or a Resume before then wrote over it. Returns
#| the event, or Nil.
method window-reset(Int $seq --> Hash) {
    self!lock;
    my %s = self.state;
    return Hash unless %s<run> eq 'paused' && (%s<pause-seq> // 0) == $seq
                       && (%s<pause><resumes_at> // Any).defined;
    # api.md §32.5: a daily-budget pause goes on when the allowance rises.
    self!emit(type => 'run-resumed', reason => %s<pause><reason> eq 'daily-budget' ?? 'new day' !! 'window reset')
}

#| When the run resumes by itself (api.md §23.4): `{seq, at}` (the seq of
#| its `run-paused`, `resumes_at` as a DateTime), or Nil.
method reset-due(--> Hash) {
    my %s = self.state;
    return Hash unless %s<run> eq 'paused';
    my $at = (%s<pause> // {})<resumes_at> // return Hash;
    %( seq => %s<pause-seq>, at => (try DateTime.new($at)) // return Hash )
}

#| Why a new budget would pause again at once, or Nil: the run's cost, or
#| the freshest reading (no refresh call in a request), reaches it.
method !reached-already(%b, %s --> Str) {
    if %b<cost>.defined && %s<cost> >= %b<cost> {
        return "This run has cost {dollars(%s<cost>)} already; a budget of {dollars(%b<cost>)} would pause again at once.";
    }
    if %b<five_hour>.defined {
        with window-reached(read-usage(:$!home, account => (%s<pause> // {})<account> // self!run-account), %b<five_hour>) -> %r {
            return "The 5-hour window is at {percent(%r<five_hour>)} already; "
                 ~ "a budget of {percent(%b<five_hour>)} would pause again at once.";
        }
    }
    Nil
}
#| Tako stops while this run works (E57 `force`, SIGINT; api.md §37.4).
#| From now on nothing is written, and the Claude processes of its running
#| stages are ended: the log reads as a crash, and the next start resumes
#| each session (runner.md §6). Chats are closed by `close-chats`.
method halt() {
    $!interrupted = True;
    my %s = self.state;
    end-processes(%s<blocks>.values.grep({ .<session> && .<state> eq 'running' && !.<chat> })
        .map({ (session-processes(.<session>, @!claude.tail.IO.basename) // ()).list }).flat.List);
}

method stop(--> Hash) {
    my %e = self!control('stop', 'run-stopped', <running waiting paused>);
    .kill for $!chat-lock.protect({ my @c = %!chats.values; %!chats = (); @c });
    my %s = self.state;
    my @pids = %!index.keys.map({ %s<blocks>{$_} })
        .grep({ .<session> && (.<state> eq 'stopped') })
        .map({ (session-processes(.<session>, @!claude.tail.IO.basename) // ()).list }).flat;
    end-processes(@pids);
    # A `run` block's command and its children: none may change the tree after the end commit.
    with $!shell-lock.protect({ my $p = $!shell; $!shell = Nil; $p }) -> $proc {
        await Promise.anyof($proc.pid, Promise.in(5));
        end-tree($proc.pid.result) if $proc.pid.status ~~ Kept;
    }
    # Its processes are gone: the end commit (runner.md §12). A failure is
    # taken up again by the next recovery.
    try { self!commit-end($_) for self!open-ends; CATCH { default { note "Tako: {$!dir.basename}: {.message}" } } }
    %e
}

method !control(Str $command, Str $type, @allowed --> Hash) {
    self!lock;
    my $state = self.state<run>;
    die X::Tako::Conflict.new(message => "Run is $state; $command needs a run that is {@allowed.join(' or ')}.")
        unless $state eq any(@allowed);
    self!emit(:$type)
}

#| Takes steps until the run waits for the human, finishes or stops.
#| Returns the run state.
method run(--> Str) {
    self!lock;
    loop {
        my %a = self.step;
        last if %a<do> eq any <wait none finish>;
    }
    self.state<run>
}

#| One step: fold, plan, write, act. Returns the action taken.
method step(--> Hash) {
    return %( do => 'none' ) if $!interrupted;
    self!lock;
    my %s = self.state;
    my %a = next-action(self!plan-graph, %s);
    my $id = %a<block>;
    given %a<do> {
        when 'start' {
            # api.md §23.4: before a stage's block-started, never in the planner.
            if %!index{$id}<node><kind> eq 'stage' && self!budget-pause($id, %s) {
                return %( do => 'wait', block => $id, reason => 'budget' );
            }
            self!start($id, %s)
        }
        when 'skip'        { self!emit(type => 'block-skipped', block => $id, reason => 'when') }
        when 'interrupted' { self!interrupted($id, %s) }
        when 'answer'      { self!answered($id, %a<answer>, %a<wait>, %s) }
        when 'loop-round'  {
            self!emit(type => 'loop-round', block => $id, round => %a<round>,
                      verdict => %a<verdict>);
        }
        when 'loop-limit' {
            my $node = %!index{$id}<node>;
            self!emit(type => 'block-waiting', block => $id, reason => 'loop-limit',
                text => "Round %a<round> of $node<max> ended and "
                      ~ "'$node<until><block> is{$node<until><not> ?? ' not' !! ''} $node<until><value>' "
                      ~ "does not hold yet.",
                choices => <another-round accept>.Array);
        }
        when 'stop'   {
            self!emit(type => 'run-stopped', reason => %a<reason>);
            # R1 stops between blocks: no process works, so the end commit
            # follows at once (runner.md §12, "The end"), as after E8.
            try { self!commit-end($_) for self!open-ends; CATCH { default { note "Tako: {$!dir.basename}: {.message}" } } }
        }
        when 'finish' { self!finish-run(%s) }
    }
    %a
}

# --- The budget (api.md §23.4, runner.md §14) ---------------------------------

#| The check before stage `id` starts: the budget in force reached writes
#| `run-paused` (`reason: "budget"`) and returns it; else Nil. `cost` is
#| checked first (it needs no call); a `five_hour` budget reads the freshest
#| reading, refreshed by one E35 call first when older than 10 minutes.
#| Then the daily budget (api.md §32.5), in `pause` mode, on the same fresh
#| reading, for a stage that is not a chat and a run not exempt: the week
#| ahead of its pace writes `run-paused` (`reason: "daily-budget"`,
#| `resumes_at` the pace's `next` + 1 minute). When a `five_hour` budget is
#| reached too, its pause resumes at the later of the two.
method !budget-pause(Str $id, %s) {
    my $budget = %s<budget>;
    my %reached;
    my $resumes = Any;
    my $reading;
    # api.md §45.6: the reading and the daily budget of the stage's account.
    my $account = self!stage-account($id);
    my &reading = { $reading //= self!fresh-reading($account) };
    if $budget ~~ Associative {
        if $budget<cost>.defined && %s<cost> >= $budget<cost> {
            %reached<cost> = (%s<cost> * 1_000_000).round / 1_000_000;
        }
        elsif $budget<five_hour>.defined {
            with window-reached(reading(), $budget<five_hour>) -> %r {
                %reached = five_hour => %r<five_hour>, seen_at => %r<seen_at>;
                $resumes = %r<resets>.later(:1minute);
            }
        }
    }
    return self!budget-paused($id, $budget, %reached, Any) if %reached<cost>:exists;
    my %daily;
    if !%!index{$id}<node><interactive> && (%s<daily_budget> // True) && read-daily-budget(:$!home, :$account)<mode> eq 'pause' {
        %daily = self!daily-ahead(reading(), $account) // %();
    }
    if %reached {
        $resumes = later($resumes, DateTime.new(pace-resumes(%daily<pace>))) if %daily;
        return self!budget-paused($id, $budget, %reached, $resumes, :$account);
    }
    return Nil unless %daily;
    my $u = %daily<reading>;
    self!emit(type => 'run-paused', reason => 'daily-budget',
              reached => %( used => $u<seven_day><used>, allowed => %daily<pace><allowed>, seen_at => $u<seen_at> // Any ),
              next => $id, resumes_at => pace-resumes(%daily<pace>), :$account)
}

#| Writes the `run-paused` of a reached budget (api.md §23.4); `account`
#| (§45.4): whose reading reached it, none for a `cost` budget.
method !budget-paused(Str $id, $budget, %reached, $resumes, :$account) {
    self!emit(type => 'run-paused', reason => 'budget', budget => $budget, reached => %reached,
              next => $id, resumes_at => $resumes.defined ?? $resumes.Str !! Any, |(:$account with $account))
}

#| `{reading, pace}` when reading `u` is ahead of the week's pace in `pause`
#| mode (api.md §32.3, §32.5), at the clock's now; else Nil.
method !daily-ahead($u, $account? --> Hash) {
    my %b = read-daily-budget(:$!home, :$account);
    return Hash unless %b<mode> eq 'pause';
    my $pace = pace($u, %b<days>.list, &!clock()) // return Hash;
    pace-ahead($u, $pace) ?? %( reading => $u, :$pace ) !! Hash
}

sub later($a, $b) { !$a.defined ?? $b !! !$b.defined ?? $a !! ($a.Instant >= $b.Instant ?? $a !! $b) }

#| ACCOUNT's newest reading (api.md §45.5), refreshed first by one E35
#| call with that account when it is missing or its `seen_at` is older
#| than 10 minutes. A failed refresh keeps the old reading.
method !fresh-reading(Str $account = 'default') {
    my $u = read-usage(:$!home, :$account);
    my $seen = $u ?? (try DateTime.new($u<seen_at> // '')) !! Nil;
    if !$seen || DateTime.now.Instant - $seen.Instant > 600 {
        my %a = launch-account($account, :$!home);
        my %r = %a<error> ?? %( error => %a<error> ) !! usage-refresh(@!claude, :$!home, account => %a);
        note "Tako: {$!dir.basename}: usage refresh before the budget check failed: %r<error>" if %r<error>;
        $u = read-usage(:$!home, :$account) // $u;
    }
    $u
}

#| Whether reading `u` reaches a `five_hour` budget `x`: its `used` is x or
#| more and its `resets_at` is still ahead. `{five_hour, seen_at, resets}`
#| (`resets` a DateTime), or Nil.
sub window-reached($u, $x --> Hash) {
    return Hash unless $u ~~ Associative && $u<five_hour> ~~ Associative;
    my $w = $u<five_hour>;
    return Hash unless $w<used> ~~ Real && $w<used> >= $x - 1e-9;
    my $resets = (try DateTime.new($w<resets_at> // '')) // return Hash;
    return Hash unless $resets.Instant > now;
    %( five_hour => $w<used>, seen_at => $u<seen_at> // Any, :$resets )
}

#| Why a budget (api.md §23.4) cannot be used, or Nil: an object with
#| `five_hour` (0 < x ≤ 1), `cost` (dollars above 0) or both.
sub budget-problem($b --> Str) is export {
    return 'budget: give five_hour, cost or both, e.g. {"five_hour": 0.7}.'
        unless $b ~~ Associative && $b.elems;
    with $b.keys.sort.first(* ∉ <five_hour cost>) {
        return "budget: \"$_\" is not a budget; use five_hour, cost or both, e.g. \{\"five_hour\": 0.7}.";
    }
    my &number = { $_ ~~ Real && $_ !~~ Bool };
    return 'budget: five_hour is a share of the window between 0 and 1, e.g. 0.7.'
        if ($b<five_hour>:exists) && !(number($b<five_hour>) && 0 < $b<five_hour> <= 1);
    return 'budget: cost is dollars for this run, more than 0, e.g. 5.0.'
        if ($b<cost>:exists) && !(number($b<cost>) && $b<cost> > 0);
    Nil
}

#| A budget pause's `reached` against its budget, as a 409 names it:
#| "5-hour window 72%, budget 70%" or "$5.12, budget $5.00".
sub reached-words($pause --> Str) {
    my %r = $pause<reached> // {};
    my %b = $pause<budget> // {};
    %r<cost>.defined
        ?? "{dollars(%r<cost>)}, budget {dollars(%b<cost> // 0)}"
        !! "5-hour window {percent(%r<five_hour> // 0)}, budget {percent(%b<five_hour> // 0)}"
}

sub percent($x --> Str) { "{($x * 100).round}%" }
sub dollars($x --> Str) { sprintf('$%.2f', $x) }

# --- Starting blocks ----------------------------------------------------------

method !start(Str $id, %s) {
    my %node = %!index{$id}<node>;
    given %node<kind> {
        when 'gate'  { self!start-gate(%node, %s) }
        when 'run'   { self!start-run(%node, %s) }
        when 'stage' { self!start-stage(%node, %s) }
        default      { die "Tako::Runner cannot start a block of kind $_" }
    }
}

method !start-gate(%node, %s) {
    my $exec = %s<blocks>{%node<id>}<exec> + 1;
    my @inputs = self!inputs(%node, %s).map(*<name>);
    self!emit(type => 'block-started', block => %node<id>, :$exec, inputs => @inputs.Array);
    my %w = type => 'block-waiting', block => %node<id>, :$exec, reason => 'gate',
            choices => <approve reject>.Array;
    %w<text> = $_ with %node<message>;
    self!emit(|%w);
}

method !start-run(%node, %s) {
    my $id = %node<id>;
    my $exec = %s<blocks>{$id}<exec> + 1;
    my $command = %node<command><kind> eq 'parameter'
        ?? %s<parameters>{%node<command><name>} !! %node<command><value>;
    my $tree-error = self!ensure-tree;
    self!emit(type => 'block-started', block => $id, :$exec, :$command);
    with $tree-error {
        self!emit(type => 'block-failed', block => $id, :$exec, class => 'cannot-start', detail => $_);
        return self!ask-human($id, $exec, $_);
    }
    my $out = self!file($id, $exec, 'output.md');
    # Not started once Stop is written; else Stop finds it in $!shell.
    my &started = -> $proc { $!shell-lock.protect: { self!stopped ?? False !! ($!shell = $proc; True) } };
    my %r = shell-run($command, :cwd(self.repo), :$out, :$!no-progress, :&started);
    $!shell-lock.protect: { $!shell = Nil };
    return if self!stopped;
    with %r<error> {
        self!emit(type => 'block-failed', block => $id, :$exec, class => %r<class>, detail => $_);
        return self!ask-human($id, $exec, $_);
    }
    self!emit(type => 'block-finished', block => $id, :$exec,
              verdict => %r<exit> == 0 ?? 'ok' !! 'failed',
              duration => self!duration(self.state<blocks>{$id}<started>), files => []);
}

method !start-stage(%node, %s) {
    my $id = %node<id>;
    my $exec = %s<blocks>{$id}<exec> + 1;
    my $session = new-session-id();
    my $where = self!where($id);
    my %p = self!performer(%node, %s);
    my @inputs = self!inputs(%node, %s);
    my $tree-error = self!ensure-tree($where);
    my $tree = $tree-error ?? Nil !! try self!snap($where);
    my $git-error = $tree-error // ($! ?? "No git working tree at {self!tree($where)}: {$!.message}" !! Nil);
    my %e = type => 'block-started', block => $id, :$exec, performer => %p<name>,
            |(project => $_ with $where), :$session, inputs => @inputs.map(*<name>).Array,
            account => self!stage-account($id);     # api.md §45.4: the id this launch uses
    %e<round> = $_ with self!round($id, %s);
    with self!choice($id, %p) { %e<model_requested> = .<model>; %e<effort_requested> = .<effort> }
    %e<tree>  = $_ with $tree;
    %e<trees> = self!snaps if self!projects;
    # api.md §30.3 (30.6 #3): the tree is pinned before `block-started`
    # names it, so no gc prunes what E54 puts back. A failed pin only costs
    # a later E54 (its object check); the stage runs.
    if $tree.defined && self!wt-event($where) {
        with pin-tree(self!main($where), $!dir.basename, $id, $exec, $tree) {
            note "Tako: {$!dir.basename}: cannot pin the tree before $id.$exec: $_";
        }
    }
    my @attachments;
    if %node<interactive> {
        @attachments = self!start-attachments(%node);
        %e<turn> = 1; %e<mode> = 'manual'; %e<stream> = 0;
        %e<attachments> = @attachments.Array if @attachments;
        # The first message, as `block-continued` carries later ones. A
        # conducted run's is conductor.md, named, not copied (api.md §34.4).
        if $id eq CONDUCTOR && self!conducted { %e<prompt_file> = 'conductor.md' }
        else { %e<message> = self!chat-message(%node, %p, @inputs) }
    }
    self!emit(|%e);

    my $why = $git-error // %p<error>;
    with $why {
        self!emit(type => 'block-failed', block => $id, :$exec, class => 'cannot-start', detail => $_);
        return %node<interactive> ?? self!end-turn($id, $exec, text => $_) !! self!ask-human($id, $exec, $_);
    }
    if %node<interactive> {
        my $first = %e<prompt_file> ?? $!dir.add(%e<prompt_file>).slurp !! %e<message>;
        return self!chat-turn($id, $exec, $first, @attachments, 'manual', how => 'fresh');
    }
    my $message = self!message(%node, %p, @inputs);
    self!drive($id, $exec, $session, 'fresh', $message, $message);
}

#| Who performs a stage: its name for the log, the verdict values its
#| contract declares, the command-line arguments that select it, and the
#| agent file's `model` and `effort` (api.md §24.1, rows 4 and 5).
#| An agent of another project (`shop-web/qa`) is read from that project's
#| main tree, its contract from `handle/name` (api.md §19.9); the home's
#| own handle means home.
method !performer(%node, %s --> Hash) {
    my $name = performer-name(%node, %s<parameters> // {});
    my $h = agent-project($name);
    my $agent = $h.defined ?? $name.substr($h.chars + 1) !! $name;
    my $repo = $h.defined && (self!all-projects{$h}:exists) ?? self!main($h) !! $!project;
    my $c = %!contracts{$name} // %!contracts{$agent} // {};
    my %p = :$name, verdicts => ($c<verdicts> // []).Array,
            task => $c<task>, skill => $name.starts-with('/'), args => [],
            model => stage-model($agent, :default($!model), :$repo, :$!home),
            effort => stage-effort($agent, :$repo, :$!home);
    unless %p<skill> {
        my $read-only = so ancestors(%!index, %node<id>).grep({ %!index{$_}<node><kind> eq 'parallel' });
        my $args = agent-args($agent, :$repo, :$!home, :$read-only);
        if $args ~~ Failure { %p<error> = $args.exception.message; $args.handled = True }
        else                { %p<args> = $args.Array }
    }
    %p
}

#| The model and effort a new execution of block ID asks for (api.md
#| §24.1, rows 3 to 5): this run's `stages` choice for the block, else the
#| agent file's (`p`, from !performer), else the fallback. A `null` effort
#| in `stages` means none, even when the agent file names one.
method !choice(Str $id, %p --> Hash) {
    my %c = model => %p<model>, effort => %p<effort>;
    # api.md §34.4: the conductor runs on the run-level choice, frozen as `stages` is.
    my $s = $id eq CONDUCTOR && self!conducted ?? self!run-choice !! (self!started<stages> // {}){$id};
    if $s ~~ Associative {
        %c<model>  = $s<model> if $s<model> ~~ Str;
        %c<effort> = $s<effort> if $s<effort>:exists;
    }
    %c
}

#| A conducted run's `model` and `effort` from `run-started` (api.md
#| §34.4), the keys that were given.
method !run-choice(--> Hash) {
    my %started = self!started;
    %( <model effort>.grep({ %started{$_}:exists }).map({ $_ => %started{$_} }) )
}

#| The model and effort of the next launch of block ID's current
#| execution, from the log (api.md §24.4): what its last `block-started` or
#| turn-starting `block-continued` asked for. A run from before these
#| fields resumes with the agent file's model and no effort, as it did.
method !launch(Str $id, %p --> Hash) {
    my $b = self.state<blocks>{$id} // {};
    $b<model_requested>.defined
        ?? %( model => $b<model_requested>, effort => $b<effort_requested> // Nil )
        !! %( model => %p<model>, effort => Nil )
}

#| The round of the innermost loop around a block, if any.
method !round(Str $id, %s) {
    my $loop = ancestors(%!index, $id).first({ %!index{$_}<node><kind> eq 'loop' })
        // return Nil;
    %s<blocks>{$loop}<round> // 1
}

#| The inputs handed over: `name` as written (`fix.diff`) and `text`.
#| An input marked `?` whose block has no result yet is left out. A diff
#| from a block in another repository than this block's gets `heading`,
#| naming that repository (api.md §19.10): `build.diff (repository shop)`.
method !inputs(%node, %s --> List) {
    my @out;
    my $here = self!where(%node<id>) // '';
    my $prefix = %node<id>.contains('/') ?? %node<id>.subst(/ '/' <-[/]>+ $/, '') ~ '/' !! '';
    for (%node<inputs> // []).list -> %in {
        my $ref = %in<ref>;
        my $name = %in<result> ?? "$ref.%in<result>" !! $ref;
        my $block = ("$prefix$ref", $ref).first({ %!index{$_}:exists });
        if !$block.defined {
            @out.push: { :$name, text => %s<parameters>{$ref} // '' };
            next;
        }
        my $fin = %s<blocks>{$block}<finished>;
        unless $fin {
            next if %in<maybe>;
            @out.push: { :$name, text => "(none: $ref has no result)" };
            next;
        }
        my $text = do given %in<result> // 'output' {
            when 'verdict'  { $fin<verdict> // '' }
            when 'question' { %s<blocks>{$block}<question> // '' }
            when 'diff'     { self!read($block, $fin<exec>, 'diff') }
            default         { self!read($block, $fin<exec>, 'output.md') }
        };
        my $there = self!where($block);
        @out.push: { :$name, :$text, |(heading => "$name (repository {self!repo-name($there)})"
                                         if (%in<result> // '') eq 'diff' && ($there // '') ne $here) };
    }
    @out.List
}

#| The message a stage starts with: skill name, task, inputs, and how to end.
method !message(%node, %p, @inputs --> Str) {
    my @parts;
    @parts.push: %p<name> if %p<skill>;
    @parts.push: $_ with %p<task>;
    @parts.push: $_ with %node<task>;
    my @all = |@inputs, |self!note-input(%node<id>);
    if @all {
        @parts.push: "# Inputs\n\n" ~ @all.map({ "## {.<heading> // .<name>}\n\n{.<text>}" }).join("\n\n");
    }
    my $how = "# How to end\n\nWhen you are done, return the structured output.";
    $how ~= " Set `verdict` to one of: {%p<verdicts>.join(', ')}." if %p<verdicts>;
    $how ~= " Your reply text is the result; write it before the structured output."
          ~ " Only if you cannot finish without an answer from the human, put that question"
          ~ " in `question` and stop. When you finished, leave `question` out.";
    @parts.push: $how;
    @parts.join("\n\n")
}

# --- Driving a session ----------------------------------------------------------

#| Runs calls of one session until the block finishes or needs the human,
#| reacting to each failure class as runner.md §5 says.
method !drive(Str $id, Int $exec, Str $session, Str $mode is copy,
              Str $message is copy, Str $full-message, Bool :$required is copy = False) {
    my %p = self!performer(%!index{$id}<node>, self.state);
    %p = |%p, |self!launch($id, %p);
    my @verdicts = %p<verdicts>.list;
    my $stream = self!file($id, $exec, 'stream.jsonl');
    my $where = self!where($id);
    # api.md §45.2: a stage's retries and answers resume in its block-started's account.
    my $account = self!block-account($id);
    loop {
        # A stopped run is final (api.md E8): its ended process is not
        # continued, and nothing more is written for it.
        return if self!stopped || $!interrupted;
        my %call = self!call($session, $mode, $message, $full-message, %p, $stream, :$required, :$where, :$account);
        return if self!stopped || $!interrupted;    # interrupted: its ended call is no failure
        my %c = classify(%call, @verdicts);
        # api.md §45.10: no login fails at once, with the command that logs it in.
        %c<detail> = login-words(launch-account($account, :$!home)) if %c<login>;
        given %c<kind> {
            when 'finished' { return self!finish-stage($id, $exec) }
            when 'question' {
                return self!emit(type => 'block-waiting', block => $id, :$exec,
                    reason => 'question', text => %c<text>, choices => ['answer']);
            }
            when 'permission' {
                my @tools = %c<denied>.map({ .<tool_name> // .<tool> // 'a tool' }).unique;
                return self!emit(type => 'block-waiting', block => $id, :$exec,
                    reason => 'permission',
                    text => "Finished with refused permissions: {@tools.join(', ')}",
                    choices => <retry accept>.Array);
            }
            when 'limit' {
                my $resets = +%c<resets>;
                my $until = DateTime.new($resets).local.truncated-to('second').Str;
                # Never spin: a reset time already past, or the limit again
                # and again, is unclear; the human decides.
                return self!ask-human($id, $exec,
                    "The usage limit was reported with a reset time already past ($until).")
                    if $resets <= time;
                return self!ask-human($id, $exec,
                    "The usage limit was reached {LIMIT-WAITS + 1} times in a row; it resets at $until.")
                    if self!limit-waits-in-a-row($id, $exec) >= LIMIT-WAITS;
                self!emit(type => 'limit-wait', block => $id, :$exec, :$until);
                &!sleep(max(0, $resets - time));
                return if self!stopped;
                ($mode, $message) = 'resume', 'continue';
                self!emit(type => 'block-continued', block => $id, :$exec,
                          reason => 'limit', :$message);
            }
            default {   # failed, or a fallback that did not help
                my $class = %c<class> // 'process-died';
                self!emit(type => 'block-failed', block => $id, :$exec, :$class,
                          detail => %c<detail> // %c<kind>);
                my $failures = self.state<blocks>{$id}<failures>;
                my @group = $class ∈ <process-died no-progress>
                    ?? <process-died no-progress> !! ($class,);
                my $n = $failures.grep(* ∈ @group).elems;
                return self!ask-human($id, $exec, %c<detail> // $class)
                    if $n > %RETRIES{$class};
                &!sleep(@!service-pauses[min($n, +@!service-pauses) - 1]) if $class eq 'service';
                return if self!stopped;
                $message = do given $class {
                    when 'missing-verdict' {
                        $required = True;
                        "Give only your verdict now, in the structured output: one of {@verdicts.join(', ')}."
                    }
                    when 'process-died' | 'no-progress' { interrupted-message(Nil) }
                    default { 'continue' }
                };
                $mode = 'resume';
                self!emit(type => 'block-continued', block => $id, :$exec,
                          reason => $class, :$message);
            }
        }
    }
}

method !stopped(--> Bool) { self.state<run> eq 'stopped' }

#| How many `limit-wait`s this execution has had since anything else
#| happened to it (its `block-continued` after each wait does not count).
method !limit-waits-in-a-row(Str $id, $exec --> Int) {
    my $n = 0;
    for $!log.events.reverse.grep({ (.<block> // '') eq $id && (.<exec> // 0) == $exec }) -> %e {
        if    %e<type> eq 'limit-wait' { $n++ }
        elsif %e<type> eq 'block-continued' && (%e<reason> // '') eq 'limit' { next }
        else  { last }
    }
    $n
}

#| One call, with the two session fallbacks verified on 2026-11-25:
#| `--resume` on an id with no conversation starts fresh with that id and
#| the full message; `--session-id` on an id already in use resumes it.
method !call(Str $session, Str $mode, Str $message, Str $full-message, %p,
             IO::Path $stream, Bool :$required, Str :$where, Str :$account = 'default' --> Hash) {
    my $schema = ending-schema(%p<verdicts>.list, :verdict-required($required));
    # api.md §45.2: an account no longer in the registry cannot start.
    my %account = launch-account($account, :$!home);
    with %account<error> { return %( lines => [], spawn-error => $_ ) }
    my %framework = self!framework-flags;
    with framework-missing(%framework) { return %( lines => [], spawn-error => $_ ) }
    my %plugin = self!plugin(%framework);
    with %plugin<error> { return %( lines => [], spawn-error => $_ ) }
    note "Tako: %plugin<note>" if %plugin<note> && !$!plugin-noted++;
    my $plugin-dir = %plugin<dir>;
    with self!ensure-tree($where) { return %( lines => [], spawn-error => $_ ) }
    my &once = -> $m, $msg {
        my $mcp-config = self!mcp-file($stream, $where);
        LEAVE { try .unlink with $mcp-config }
        my $before = exec-totals(read-stream($stream))<cost>;
        my %c = invoke(@!claude,
               cli-args(:message($msg), :$session, :mode($m), :performer-args(%p<args>.list),
                        :$schema, :model(%p<model>), :effort(%p<effort>), :$plugin-dir, :$!max-turns, :$mcp-config,
                        settings => merge-settings(self!read-rule($where), self!rule-settings), :%framework),
               :cwd(self!tree($where)), :$stream, :$!no-progress, :$!home, :%account);
        # api.md §23.2: this call's own cost goes to usage.jsonl (§45.5: its account's).
        record-cost(exec-totals(read-stream($stream))<cost> - $before, :$!home, account => %account<id>);
        %c
    };
    my %call = once($mode, $message);
    return %call if $!interrupted;
    my $kind = classify(%call, %p<verdicts>.list)<kind>;
    if $kind eq 'no-conversation' && $mode eq 'resume' {
        my $msg = $message eq $full-message ?? $full-message !! "$full-message\n\n$message";
        %call = once('fresh', $msg);
    }
    elsif $kind eq 'session-conflict' && $mode eq 'fresh' {
        %call = once('resume', $message);
    }
    %call
}

#| Writes the output and the diff, then `block-finished`.
method !finish-stage(Str $id, Int $exec) {
    my $b = self.state<blocks>{$id};
    my @lines = read-stream(self!file($id, $exec, 'stream.jsonl'));
    my @calls = split-calls(@lines).map({ outcome-of($_) });
    my %last = @calls ?? @calls.tail !! outcome-of(());
    my %totals = exec-totals(@lines);
    # The reply is that of the last call that said something: a call that
    # only gave the verdict asked for does not replace it.
    self!file($id, $exec, 'output.md').spurt(@calls.reverse.map(&reply-text).first(*.chars) // '');
    my @files;
    my $where = self!where($id);
    with $b<tree> -> $before {
        # The tree in `block-started` is referenced by nothing, so `git gc`
        # may have pruned it by now (or the repository is gone): the block
        # still finishes, and the diff file says why there is no diff.
        with try tree-diff(self!tree($where), $before, self!snap($where)) -> %d {
            self!file($id, $exec, 'diff').spurt(%d<diff>);
            @files = %d<files>.list;
        }
        else {
            self!file($id, $exec, 'diff').spurt(
                "Diff unavailable: the working tree recorded at the start ($before) "
                ~ "could not be compared: {$!.message.trim}\n");
        }
    }
    my %e = type => 'block-finished', block => $id, :$exec,
            usage => %totals<usage>, cost => %totals<cost>,
            duration => self!duration($b<started>), files => @files.Array;
    my $so = %last<result><structured_output>;
    %e<verdict> = $_ with ($so ~~ Associative ?? $so<verdict> !! Nil);
    # api.md §24.3: what Claude really ran, from the stream; null when it named none.
    %e<model> = @calls.reverse.map(*<model>).first(*.defined) // Nil;
    self!emit(|%e)
}

#| A failure wait (api.md §5).
method !ask-human(Str $id, $exec, Str $text) {
    self!emit(type => 'block-waiting', block => $id, :$exec, reason => 'failure', :$text,
              choices => <retry afresh skip>.Array)
}

# --- Recovery and answers -------------------------------------------------------

#| A block the log shows running, with no process of this runner: Tako
#| stopped while it ran (§6). Treated as "process died".
method !interrupted(Str $id, %s) {
    my %node = %!index{$id}<node>;
    my $b = %s<blocks>{$id};
    my $exec = $b<exec>;
    given %node<kind> {
        when 'gate' {
            return self!emit(type => 'block-waiting', block => $id, :$exec, reason => 'gate',
                             choices => <approve reject>.Array, |(text => $_ with %node<message>));
        }
        when 'run' {
            self!emit(type => 'block-failed', block => $id, :$exec, class => 'process-died',
                      detail => 'Tako stopped while the command ran');
            return self!ask-human($id, $exec, 'Tako stopped while the command ran');
        }
    }
    # A chat: driven on if its process is ours, else its turn ends here
    # (a chat is never continued by itself, runner.md §6).
    if $b<chat> {
        return self!drive-chat($id, $exec) if self!live-chat($id);
        my $detail = "Claude's process for this chat ended while Tako was not watching it.";
        self!emit(type => 'block-failed', block => $id, :$exec, class => 'process-died', :$detail);
        return self!end-turn($id, $exec, text => "$detail Send a message to go on.");
    }
    self!emit(type => 'block-failed', block => $id, :$exec, class => 'process-died',
              detail => 'Tako stopped while the block was running');
    my $failures = self.state<blocks>{$id}<failures>;
    return self!ask-human($id, $exec, 'Tako stopped while the block was running')
        if $failures.grep(* eq any <process-died no-progress>) > %RETRIES<process-died>;
    my $message = interrupted-message(self!last-message($id, $exec));
    self!emit(type => 'block-continued', block => $id, :$exec, reason => 'process-died', :$message);
    my %p = self!performer(%node, %s);
    self!drive($id, $exec, $b<session>, 'resume', $message,
               self!message(%node, %p, self!inputs(%node, %s)));
}

#| The message of the last `block-continued` of this execution, if the
#| session may never have received it.
method !last-message(Str $id, $exec) {
    my @e = $!log.events.grep({ (.<block> // '') eq $id && (.<exec> // 0) == $exec });
    return Nil unless @e >= 2 && @e[*-2]<type> eq 'block-continued';
    @e[*-2]<message>
}

sub interrupted-message($last) {
    "You were interrupted: your process ended before you finished. Check the "
    ~ "state of your own work in the repository before you go on, then continue the task."
    ~ ($last ?? "\n\nThe last message sent to you, which you may not have seen:\n\n$last" !! '')
}

method !answered(Str $id, %answer, %wait, %s) {
    my %node = %!index{$id}<node>;
    my $exec = %wait<exec>;
    my $choice = %answer<choice>;
    my $text = %answer<text>;
    given %wait<reason> {
        when 'turn' { self!answered-turn($id, $exec, %answer, %s) }
        when 'tool' { self!answered-tool($id, $exec, %answer, %wait) }
        when 'gate' {
            my $verdict = $choice eq 'approve' ?? 'approved' !! 'rejected';
            self!file($id, $exec, 'output.md').spurt($text // '');
            self!emit(type => 'block-finished', block => $id, :$exec, :$verdict,
                      duration => self!duration(%s<blocks>{$id}<started>), files => []);
            # R1: Tako::Plan stops the run on the next step.
        }
        when 'loop-limit' {
            if $choice eq 'another-round' {
                self!emit(type => 'loop-round', block => $id,
                          round => (%s<blocks>{$id}<round> // 1) + 1,
                          verdict => verdict-of(%s, %node<until><block>));
            }
            else { self!emit(type => 'block-finished', block => $id) }
        }
        # api.md §42.7: a chat whose new round's tree could not be made.
        when 'failure' & { %s<blocks>{$id}<chat> && $choice eq 'retry' } { self!retry-round($id, $exec, %s) }
        default {
            given $choice {
                when 'skip'   { self!emit(type => 'block-skipped', block => $id, reason => 'human') }
                when 'afresh' { self!start($id, %s) }
                when 'accept' { self!finish-stage($id, $exec) }
                when 'retry' | 'answer' {
                    return self!start($id, %s) if %node<kind> ne 'stage';
                    my $message = $choice eq 'answer' ?? $text
                        !! %wait<reason> eq 'permission'
                            ?? 'Some tool calls were refused. Finish the task without them, '
                               ~ 'or say exactly what you could not do.'
                            !! 'Try again: continue the task.';
                    self!emit(type => 'block-continued', block => $id, :$exec,
                              reason => $choice, :$message,
                              |(account => self!block-account($id) if $choice eq 'answer'));
                    my %p = self!performer(%node, %s);
                    self!drive($id, $exec, %s<blocks>{$id}<session>, 'resume', $message,
                               self!message(%node, %p, self!inputs(%node, %s)));
                }
            }
        }
    }
}

method !finish-run(%s) {
    self!commit-end($_) for self!open-ends;
    my @done = $!log.events.grep({ .<type> eq 'block-finished' });
    my %usage = input  => [+](@done.map({ .<usage><input>  // 0 })),
                output => [+](@done.map({ .<usage><output> // 0 }));
    self!emit(type => 'run-finished', duration => self!duration(%s<started>),
              :%usage, cost => (%s<cost> * 1_000_000).round / 1_000_000);
}

# --- The worktree's end, merge and discard (runner.md §12, api.md §11) ----------------

#| The projects (handles; undefined for home, first) whose worktree has
#| no end commit since the last event of a block that works in it (a chat
#| reopened by E16 commits again at its Done). api.md §19.11.
method !open-ends(--> List) {
    my (%where, %last, %commit, @order);
    for $!log.events.kv -> $i, %e {
        with %e<block> {
            %where{$_} = %e<project> // '' if %e<type> eq 'block-started';
            %last{%where{$_} // ''} = $i;
        }
        # api.md §30.1 rule 4: a rewind counts as a block event (the tree may have changed).
        if %e<type> eq 'run-rewound' { %last{$_} = $i for ('', |@order) }
        next unless %e<type>.starts-with('worktree-');
        my $k = %e<project> // '';
        @order.push: $k if %e<type> eq 'worktree-created';
        %commit{$k} = $i if %e<type> eq 'worktree-committed';
    }
    @order.unique.sort({ $_ ne '' })
          .grep({ !(%commit{$_}:exists) || %commit{$_} < (%last{$_} // -1) })
          .map({ $_ eq '' ?? Str !! $_ }).List
}

#| The result diff of project `h`: `result.diff` (home), `result.<handle>.diff`.
method !result-file($h --> IO::Path) { $!dir.add($h.defined ?? "result.$h.diff" !! 'result.diff') }

#| "The end", steps 1 to 4, for the worktree of project `h`: the end commit
#| on `base`, its result diff, `worktree-committed` (with `reason` for hand
#| edits, E21), then the branch moves.
method !commit-end($h?, Str :$reason) {
    my $w = self!wt-event($h);
    my $path = $w<path>.IO;
    my %c = end-commit(self!main($h), $path, $w<branch>, $w<base>, self!task-line,
                       exclude => linked-paths(($w<setup> // []).list));
    self!result-file($h).spurt(%c<diff>);
    self!emit(type => 'worktree-committed', |(project => $_ with $h), commit => %c<commit>,
              files => %c<files>.Array, |(:$reason with $reason));
    move-branch(self!main($h), $w<branch>, %c<commit>, $path);
}

#| What the user changed in the worktree of project `h` since its end
#| commit (api.md §11.4): `git status` there, linked folders left out.
method !hand-edits($h? --> List) {
    my $w = self!wt-event($h) // return ();
    worktree-changes($w<path>.IO, links => linked-paths(($w<setup> // []).list))
}

#| The first line of the run's task (the first `text` parameter without a
#| default), else "Tako run <id>".
method !task-line(--> Str) {
    my $p = (%!graph<parameters> // []).first({ .<kind> eq 'text' && !.<default>.defined });
    my $task = $p ?? (self.state<parameters>{$p<name>} // '') !! '';
    ($task.lines.first(*.trim) // '').trim || "Tako run {$!dir.basename}"
}

#| The fold's worktree entry of project `h`; dies with X::Tako::Conflict
#| when the run has none there.
method !entry(%s, $h --> Hash) {
    my $k = $h // '';
    %s<worktrees>.first({ (.<project> // '') eq $k })
        // die X::Tako::Conflict.new(message => $h.defined
               ?? "Run {$!dir.basename} has no worktree in $h."
               !! "Run {$!dir.basename} has no worktree; it worked in the main tree.")
}

#| E20: whether E21 would merge now, from git (api.md §11.4), in the main
#| tree of `project` (a handle; absent: home, §19.12). `busy` is the id of
#| a run whose block works in that main tree, `busy-project` the E13 id of
#| that run's project (E20 `run_project`). Dies with X::Tako::Conflict
#| unless that result is committed.
method merge-check(:$busy, :$busy-project, :$project --> Hash) { self!check(:$busy, :$busy-project, :$project)<check> }

#| E20 and E21 judge the same end (api.md §11.4): with hand edits in the
#| worktree, a candidate end made of them (objects only, no event). Returns
#| `check` (E20's answer, `hand_edits` when there are any) and `candidate`
#| (the end-commit of the hand edits, or {}).
method !check(:$busy, :$busy-project, :$project --> Hash) {
    my %s = self.state;
    my $w = self!entry(%s, $project);
    my $of = $project.defined ?? " in $project" !! '';
    die X::Tako::Conflict.new(message => "The result of {$!dir.basename}$of is not committed yet: the run is %s<run>.")
        if $w<state> eq 'open';
    die X::Tako::Conflict.new(message => "The result of {$!dir.basename}$of was $w<state>.")
        unless $w<state> eq 'committed';
    my $main = self!main($project);
    my @hand = self!hand-edits($project);
    my %candidate;
    %candidate = end-commit($main, $w<path>.IO, $w<branch>, $w<base>, self!task-line,
                            exclude => linked-paths(((self!wt-event($project) // {})<setup> // []).list)) if @hand;
    # `applied` is judged on that end too: hand edits not in the user's branch are not applied.
    my %m = merge-check($main, $w<base>, %candidate<commit> // $w<end>,
                        (%candidate ?? %candidate<files> !! $w<files>).list);
    %m<run> = $busy // Any;
    %m<run_project> = $busy.defined ?? $busy-project // Any !! Any;
    %m<can> = so %m<into> && !%m<busy_git> && !%m<conflicts> && !%m<dirty> && !$busy && !%m<applied>;
    %m<hand_edits> = @hand.Array if @hand;
    %( check => %m, :%candidate )
}

#| E21: the run's own change (base → end) of the worktree of `project`
#| (absent: home, api.md §19.12) as one commit on the user's current branch
#| in that project's main tree (runner.md §12, "Merge"). Dies with
#| X::Tako::Conflict (and `extra` for the body) unless E20 says `can`.
#| Returns `worktree-merged`; a refusal by git after it is `worktree-failed`.
method merge(:$busy, :$busy-project, :$busy-name, :$project, :$project-name = ($project // $!project.basename) --> Hash) {
    self!lock;
    my $w = self!wt-event($project);
    my $id = $!dir.basename;
    my $main = self!main($project);
    my %at = |(project => $_ with $project);
    # Hand edits are never lost (api.md §11.4): they become a new end. Its
    # objects are made first and every check runs against it, as E20's do,
    # so a refusal writes nothing.
    my %c = self!check(:$busy, :$busy-project, :$project);
    my %m = %c<check>;
    my %hand = %c<candidate>;
    my $in = $project.defined ?? " in $project" !! '';
    my &no = -> $message, *%extra { die X::Tako::Conflict.new(:$message, :%extra) };
    no("Your main tree{$in} is in the middle of a git %m<busy_git>. Finish or abort it, then merge again.",
       busy_git => %m<busy_git>) if %m<busy_git>;
    no("Your main tree{$in} has no branch checked out (a detached or unborn HEAD). Check out a branch, then merge again.")
        unless %m<into>;
    no("Claude is working in the main folder (chat {$busy-name // $_}). Merge waits until its turn ends.", run => $_,
       run_project => $busy-project // Any) with $busy;
    no("The run's change conflicts with %m<into> in{$project.defined ?? " $project" !! ''}: {%m<conflicts>.join(', ')}. Merge it yourself{$project.defined ?? ' there' !! ''}: "
       ~ "git cherry-pick {worktree-branch($id)}, then press Clean up.", conflicts => %m<conflicts>.Array)
        if %m<conflicts>;
    no("These files have uncommitted changes in your tree{$in}, and the run changed them too: "
       ~ "{%m<dirty>.join(', ')}. Commit or stash them, then merge again.", dirty => %m<dirty>.Array)
        if %m<dirty>;
    no("The change is already in {%m<into>}{$in}. Press Clean up.") if %m<applied>;
    my %e;
    if %hand {
        self!result-file($project).spurt(%hand<diff>);
        %e = self!emit(type => 'worktree-committed', |%at, commit => %hand<commit>, files => %hand<files>.Array,
                       reason => 'hand edits');
    }
    # From the first event on, every failure ends in `worktree-failed`.
    {
        move-branch($main, $w<branch>, %hand<commit>, $w<path>.IO) if %hand;
        my $from = $project.defined ?? " (from {$!project.basename})" !! '';
        # api.md §42.7: a round after the first says which.
        my $round = self!round-of($project);
        my $commit = merge-commit($main, %m<tree>, %m<head>,
                                  "{self!task-line}{" (round $round)" if $round > 1}\n\nTako run $id$from");
        %e = self!emit(type => 'worktree-merged', |%at, into => %m<into>, onto => %m<head>, :$commit);
        with ff-merge($main, $commit) { die $_ }
        CATCH {
            default {
                self!emit(type => 'worktree-failed', |%at, step => 'merge', detail => .message.trim);
                return %e;
            }
        }
    }
    self!clean-up($project);
    %e
}

#| E22 (Discard, Clean up) for the worktree of `project` (absent: home):
#| `worktree-discarded`, then the worktree and the branch go. The end
#| commit stays in the log. Hand edits in the worktree refuse it (409,
#| `dirty_worktree`) unless `force`: only then is `git worktree remove
#| --force` used.
method discard(Bool :$force, :$project --> Hash) {
    self!lock;
    my %s = self.state;
    my $id = $!dir.basename;
    my $w = self!entry(%s, $project);
    my $of = $project.defined ?? " in $project" !! '';
    die X::Tako::Conflict.new(message => "Run $id is still %s<run>. Stop it first.")
        unless %s<run> eq any <finished stopped>;
    die X::Tako::Conflict.new(message => "The result of $id$of is not committed yet.") if $w<state> eq 'open';
    die X::Tako::Conflict.new(message => "The result of $id$of was already $w<state>.")
        unless $w<state> eq 'committed';
    unless $force {
        with self!hand-edits($project) -> @files {
            die X::Tako::Conflict.new(
                message => "You changed files in the worktree{$of} after the run ended: {@files.join(', ')}. "
                         ~ "They are lost if you discard. Merge to keep them, or discard anyway.",
                extra => { dirty_worktree => @files.Array }) if @files;
        }
    }
    my %e = self!emit(type => 'worktree-discarded', |(project => $_ with $project));
    self!clean-up($project, :$force);
    %e
}

# --- Run again from a stage (E54, api.md §30) --------------------------------------

#| E54: checks in the order of api.md §30.5 (each refusal writes nothing:
#| X::Tako::Invalid for a 400, X::Tako::Conflict for a 409, `dirty_worktree`
#| in its extra), then `run-rewound`, then the worktree is put back
#| (api.md §30.3). The run is driven by the caller. Returns the event.
method rerun(Str :$block!, Str :$text, Bool :$force --> Hash) {
    my &no = -> $message, *%extra { die X::Tako::Conflict.new(:$message, :%extra) };
    # api.md §34.8: an inferred state is no place to restart from.
    no('Claude conducted this run; start a new run.') if self!conducted;
    my $node = (%!index{$block} // {})<node>;
    die X::Tako::Invalid.new(message => "$block is not a stage of {%!graph<pipeline> // 'this pipeline'}.")
        unless $node && $node<kind> eq 'stage';
    my %s = self.state;
    no("Run is %s<run>. Stop it first, then run again from a stage.") unless %s<run> eq any <finished stopped>;
    # The two refusals that clear by themselves carry `code: busy` (a retry may pass).
    { self!lock; CATCH { when X::Tako::Conflict { no(.message, code => 'busy') } } }
    my $w = %s<worktree> // no("Run again needs the run's own worktree; this run worked in your main folder.");
    no('This run works in several repositories. Run again works only in a run with one.')
        if %s<projects> || %s<worktrees> > 1;
    no("The worktree of this run is gone: it was $w<state>.") if $w<state> eq any <merged discarded>;
    no('The worktree of this run is not committed yet. Wait for the stop to end, then run again.', code => 'busy')
        unless $w<state> eq 'committed';
    no('Restore it from History first.') if ((%s<archived> // {})<by> // '') eq 'user';
    my $name = $node<name> // $block;
    my $tree = self!tree-before($block)
        // no("The stage $name never started here. Run again from a stage that ran.");
    no("The snapshot from before $name is gone (git removed it). Start a new run instead.")
        if objects-missing($!project, $tree);
    my @blocks = rerun-blocks(%!graph, $block, %s<blocks>.keys.grep({ %s<blocks>{$_}<switched-off> }).Set);
    my $named = @blocks.Set;
    my @rest = block-order(%!graph).grep({ $_ ∉ $named });
    with @rest.first({ %s<blocks>{$_}<state> ne any <done skipped> }) {
        no("Block $_ did not finish. Run again from it, or from a stage before it.");
    }
    # R1: a gate before the stage that was rejected, and no loop around it
    # tests it, would stop the run again at once (the test of Tako::Plan).
    with @rest.first(-> $id {
        my $b = %s<blocks>{$id};
        %!index{$id}<node><kind> eq 'gate' && $b<state> eq 'done' && ($b<finished><verdict> // '') eq 'rejected'
            && $id ∉ ancestors(%!index, $id).grep({ %!index{$_}<node><kind> eq 'loop' })
                                            .map({ %!index{$_}<node><until><block> }).list
    }) { no("The gate $_ was rejected. Run again from a stage before it.") }
    unless $force {
        with self!hand-edits -> @files {
            no("You changed files in the worktree after the run ended: {@files.join(', ')}. "
               ~ "They are lost if you run again. Merge to keep them, or run again anyway.",
               dirty_worktree => @files.Array) if @files;
        }
    }
    # Write first, then act. Not through `emit`: this is the event that opens a stopped run.
    my %e = $!log.append(%( type => 'run-rewound', from => $block, blocks => @blocks.Array, :$tree,
                            |(:$text if $text.defined && $text.trim) ));
    self!put-back($tree);
    %e
}

#| api.md §30.3: the tree of the stage's first `block-started` since it
#| last went back to `pending` (the run's start, a `loop-round` of a loop
#| around it, a `run-rewound` naming it). Not its latest: an `afresh`
#| snapshots a failed attempt's leftovers. Nil when there is none.
method !tree-before(Str $stage --> Str) {
    my @loops = ancestors(%!index, $stage).grep({ %!index{$_}<node><kind> eq 'loop' });
    my ($tree, $started) = Str, False;
    for $!log.events -> %e {
        my $back = %e<type> eq 'run-started'
            || (%e<type> eq 'loop-round' && (%e<block> // '') ∈ @loops)
            || (%e<type> eq 'run-rewound' && $stage ∈ (%e<blocks> // []).list);
        if $back { ($tree, $started) = Str, False; next }
        if %e<type> eq 'block-started' && (%e<block> // '') eq $stage && !$started {
            $started = True;
            $tree = %e<tree> // Str;
        }
    }
    $tree
}

#| Steps 1 to 4 of api.md §30.3: the folder exists (made again from the
#| branch and set up when gone), the tracked files become `tree` (ignored
#| files stay), then the setup again, which copies only what is missing.
#| A failure writes `run-stopped` (`rewind failed`, git's message as
#| `detail`), then the end is committed as after any stop. True when put back.
method !put-back(Str $tree --> Bool) {
    my $why = self!ensure-tree;
    without $why {
        my $w = self!wt-event(Str);
        my @setup = ($w<setup> // []).list;
        try {
            restore($w<path>.IO, $tree, exclude => linked-paths(@setup));
            CATCH { default { $why = .message } }
        }
        $why //= run-setup($!project, $w<path>.IO, @setup);
    }
    return True without $why;
    self!emit(type => 'run-stopped', reason => 'rewind failed', detail => $why.trim);
    try { self!commit-end($_) for self!open-ends; CATCH { default { note "Tako: {$!dir.basename}: {.message}" } } }
    False
}

#| api.md §30.2: the blocks E54 sets back to `pending`: the containers
#| around the stage, the stage, and every block after it in source order
#| (depth first, nested ones too). Blocks in `off` (switched off at the
#| start) are left out.
sub rerun-blocks(%graph, Str $stage, $off --> List) is export {
    my @out;
    my $after = False;
    my sub every(%b) {
        return if %b<id> ∈ $off;
        @out.push: %b<id>;
        every($_) for (%b<children> // []).list;
    }
    my sub holds(%b --> Bool) { so (%b<children> // []).first({ .<id> eq $stage || holds($_) }) }
    my sub walk(@blocks) {
        for @blocks -> %b {
            if    $after             { every(%b) }
            elsif %b<id> eq $stage   { $after = True; every(%b) }
            elsif holds(%b)          { @out.push: %b<id>; walk((%b<children> // []).list) }
        }
    }
    walk((%graph<blocks> // []).list);
    @out.List
}

#| Every block id of the graph in source order, depth first.
sub block-order(%graph --> List) {
    my @out;
    my sub walk(@blocks) { for @blocks -> %b { @out.push: %b<id>; walk((%b<children> // []).list) } }
    walk((%graph<blocks> // []).list);
    @out.List
}

#| Step 5 for the worktree of project `h`: removed and the branch deleted,
#| then `worktree-removed`; a failure is `worktree-failed` (`remove`).
method !clean-up($h?, Bool :$force) {
    my $w = self!wt-event($h);
    # Plans a chat wrote in the worktree go to the run folder first (V13).
    my $plans = self!plans-dir($h);
    if $w && $plans.d {
        for $plans.dir.grep(*.f) -> $f {
            $!dir.add('plans').mkdir;
            my $to = $!dir.add("plans/{$f.basename}");
            $f.copy($to) unless $to.e;
        }
    }
    my %at = |(project => $_ with $h);
    # api.md §30.3: the pinned trees go with the worktree, before `worktree-removed`.
    with unpin-run(self!main($h), $!dir.basename) { note "Tako: {$!dir.basename}: $_" }
    with remove-worktree(self!main($h), $w<path>.IO, $w<branch>, :$force,
                         links => linked-paths(($w<setup> // []).list)) {
        self!emit(type => 'worktree-failed', |%at, step => 'remove', detail => $_);
    }
    else { self!emit(type => 'worktree-removed', |%at) }
}

#| Recovery of every worktree of the run (runner.md §12, §13): per
#| project, the step Tako stopped in is finished or undone, as the table
#| says. Returns the events written.
method recover-worktree(--> List) {
    my @e = $!log.events;
    # The last `worktree-created` of each project: a new round (api.md §42.7) replaces the first.
    my @created = @e.grep({ .<type> eq 'worktree-created' }).reverse.unique(as => { .<project> // '' }).reverse;
    return () unless @created;
    self!lock;
    my $before = @e.elems;
    # api.md §30.3: a `run-rewound` with no `block-started` and no
    # `run-stopped` after it is put back again (a failure stops the run).
    # Nor a `run-finished` (every block skipped): the end is committed, and
    # this runs at every server start, so hand edits since would be lost.
    with @e.first({ .<type> eq 'run-rewound' }, :k, :end) -> $k {
        self!put-back(@e[$k]<tree>)
            unless @e[$k ^.. *].first({ .<type> eq any <block-started run-stopped run-finished> });
        @e = $!log.events;
    }
    # The last one: a run stopped again after E54 needs its end commit too.
    my $stopped = @e.first({ .<type> eq 'run-stopped' }, :k, :end);
    for @created -> $w {
        my $h = $w<project> // Str;
        my $k = $h // '';
        my &mine = { .<type>.starts-with('worktree-') && (.<project> // '') eq $k };
        my $last = @e.grep(&mine).tail;
        my $main = self!main($h);
        if $stopped.defined && !@e[$stopped ^.. *].first({ mine($_) && .<type> eq 'worktree-committed' }) {
            self!commit-end($h);
        }
        elsif $last<type> eq 'worktree-committed' {
            move-branch($main, $w<branch>, $last<commit>, $w<path>.IO)
                if (branch-at($main, $w<branch>) // '') ne $last<commit>;
        }
        elsif $last<type> eq 'worktree-merged' {
            if contains-commit($main, $last<commit>, $last<into>) { self!clean-up($h) }   # merged: clean, no force
            else {
                self!emit(type => 'worktree-failed', |(project => $_ with $h), step => 'merge',
                          detail => 'Tako stopped during the merge; nothing was merged.');
            }
        }
        elsif $last<type> eq 'worktree-discarded'
              || ($last<type> eq 'worktree-failed' && ($last<step> // '') eq 'remove') {
            # Never --force here (only E22 with `force: true` uses it): edits made
            # since make git refuse, and the refusal is `worktree-failed`.
            self!clean-up($h);
        }
    }
    $!log.events[$before .. *].List
}

# --- Chats (api.md §10, runner.md §7) ----------------------------------------------

#| E17: the user pressed Stop. Writes `block-interrupted`, denies an open
#| tool request, then sends Claude's interrupt; the turn then ends with its
#| `block-waiting`. Dies with X::Tako::Conflict unless Claude is working
#| in the chat (its last event starts or continues a turn, or asks for a tool).
method interrupt(Str $id --> Hash) {
    self!lock;
    my ($e, $request);
    $!chat-lock.protect: {
        my $b = self.state<blocks>{$id};
        my $tool = $b && $b<wait> && ($b<wait><reason> // '') eq 'tool';
        die X::Tako::Conflict.new(message => "Claude is not working in $id.")
            unless $b && $b<chat> && ($b<state> eq 'running' || $tool);
        $request = $b<wait><request> if $tool && !$b<answer>;   # an answered one gets its answer
        $e = self!emit(type => 'block-interrupted', block => $id, exec => $b<exec>);
    }
    with self!live-chat($id) -> $chat {
        $chat.send(permission-line($request, False, STOPPED)) with $request;
        $chat.interrupt;
    }
    $e
}

#| E16: continue the last execution of a finished stage as a chat. Writes
#| `block-continued` (reason `chat`), then resumes the session with the
#| message. The turn is driven by `run`.
method continue-chat(Str $id, Str :$text = '', :@files, Str :$mode = 'manual', :%asked --> Hash) {
    self!lock;
    my %s = self.state;
    my $b = %s<blocks>{$id};
    my $node = (%!index{$id} // {})<node>;
    my &no = { die X::Tako::Conflict.new(message => $_) };
    no("There is no stage $id.") unless $node && $node<kind> eq 'stage';
    no("Block $id is not done; it can be continued as a chat once it has finished.")
        unless $b<state> eq 'done' && $b<exec>;
    no("Block $id has no session to continue.") unless $b<session>;
    my $h = self!where($id);
    my $k = $h // '';
    my $round = False;
    with %s<worktrees>.first({ (.<project> // '') eq $k }) {
        no("The worktree of this run is gone: it was discarded.") if .<state> eq 'discarded';
        # api.md §42.7: after a merge, a new round (checked below, made after the other checks).
        $round = .<state> eq 'merged' || self!round-pending($h);
    }
    no("Run is %s<run>; a stage can be continued as a chat when the run waits or has finished.")
        unless %s<run> eq any <waiting finished>;
    with %s<chat-working> { no("Wait for Claude's turn in $_ to end, or press Stop.") }
    die X::Tako::Invalid.new(message => "mode must be one of: {@CHAT-MODES.join(', ')}.")
        unless $mode ∈ @CHAT-MODES;
    die X::Tako::Invalid.new(message => 'A chat needs a text or an attachment.')
        unless $text.trim || @files;
    with choice-problem(%asked) { die X::Tako::Invalid.new(message => $_) }
    self!check-account(%asked<account>) if %asked<account>:exists;
    my $tree-problem = $round ?? self!new-round($h, %s) !! Nil;
    my $exec = $b<exec>;
    # api.md §24.1: E16 starts from the stage's last block-started.
    my $started = $!log.events.grep({ .<type> eq 'block-started' && (.<block> // '') eq $id }).tail // {};
    my %base = $started<model_requested>.defined
        ?? %( model => $started<model_requested>, effort => $started<effort_requested> // Nil )
        !! self!choice($id, self!performer($node, %s));
    my @attachments = @files ?? save-attachments($!dir, @files).list !! ();
    my %e = self!emit(|self!turn-event($id, $exec, 'chat', ($b<turn> // 1) + 1, $mode, $text, @attachments,
                                       |next-choice(%base, %asked), |self!next-account($id, %asked)));
    # api.md §42.7 step 4: the new round's tree could not be made. The
    # block waits with reason `failure`; `retry` makes the tree again and
    # sends this message. Never "your turn": Done there would commit an
    # empty round.
    with $tree-problem {
        self!emit(type => 'block-failed', block => $id, :$exec, class => 'cannot-start', detail => $_);
        self!round-wait($id, $exec, $_);
        return %e;
    }
    self!open-chat($id, $exec, $text, @attachments, $mode, how => 'resume');
    %e
}

#| The wait of a round whose tree could not be made (api.md §42.7 step 4):
#| reason `failure`, only `retry` (afresh would drop the session, skip or
#| Done would end an empty round; Stop stays).
method !round-wait(Str $id, $exec, Str $why) {
    self!emit(type => 'block-waiting', block => $id, :$exec, reason => 'failure',
              text => "The run's worktree for this round could not be made: $why", choices => ['retry'])
}

#| `retry` on a round's failure wait: the tree again; then the turn E16
#| began (its message, attachments, mode and model) as a `block-continued`
#| with reason `retry`, and the chat goes on. A tree that still cannot be
#| made waits again.
method !retry-round(Str $id, $exec, %s) {
    my $b = %s<blocks>{$id};
    my $start = $b<turn-start> // {};
    with self!ensure-tree(self!where($id)) {
        self!emit(type => 'block-failed', block => $id, :$exec, class => 'cannot-start', detail => $_);
        return self!round-wait($id, $exec, $_);
    }
    my $text = $start<message> // '';
    my @attachments = ($start<attachments> // []).list;
    my $mode = $start<mode> // $b<mode> // 'manual';
    self!emit(|self!turn-event($id, $exec, 'retry', $start<turn> // ($b<turn> // 1), $mode, $text, @attachments,
                               model => $start<model_requested> // Str, effort => $start<effort_requested> // Nil,
                               account => self!block-account($id),
                               # api.md §45.8: a switch that has not resumed yet still copies.
                               |(account-from => $_ with ($start<transcript> ?? $start<account_from> !! Nil))));
    self!chat-turn($id, $exec, $text, @attachments, $mode, how => 'resume');
}

#| Whether project `h`'s worktree has a new round written but not yet
#| taken up: its last event is a `worktree-created` after a merge, with no
#| block event since (Tako stopped between steps 3 and 5 of api.md §42.7).
method !round-pending($h --> Bool) {
    my $k = $h // '';
    my @e = $!log.events;
    my $last = @e.first({ .<type>.starts-with('worktree-') && (.<project> // '') eq $k }, :k, :end) // return False;
    return False unless @e[$last]<type> eq 'worktree-created' && self!round-of($h) > 1;
    !@e[$last ^.. *].first({ .<block>.defined })
}

#| E16 after a merge (api.md §42.7), steps 1 to 4, under runner.lock: the
#| first round must be cleaned up and nothing may stand at its path or
#| branch (X::Tako::Conflict otherwise, nothing written); `result.diff`
#| becomes `result.<n>.diff`; a second `worktree-created` with the same
#| path and branch and a new base; then `git worktree add` and the setup.
#| Returns Nil, or why the tree could not be made (the event stays:
#| `retry` on the failure wait makes the tree).
method !new-round($h, %s --> Str) {
    my $w = self!wt-event($h);
    my $main = self!main($h);
    my $branch = $w<branch>;
    unless self!round-pending($h) {
        my $entry = self!entry(%s, $h);
        my &no = { die X::Tako::Conflict.new(message => $_) };
        no("Tako is still cleaning up the first round. Try again in a moment.")
            unless $entry<state> eq 'merged' && $entry<removed>;
        no("There is a folder at {$w<path>}, where the run's worktree goes. Move or delete it, then continue.")
            if $w<path>.IO.e;
        no("The branch $branch exists in {$h // $!project.basename}. Delete it, then continue.")
            if branch-at($main, $branch);
        my $n = self!round-of($h);
        my $from = self!result-file($h);
        my $to = $!dir.add($h.defined ?? "result.$h.$n.diff" !! "result.$n.diff");
        $from.rename($to, :createonly) if $from.f && !$to.e;
        ignore-runs($main);
        my %base = (try make-base($main, $!dir.basename))
            // return "Cannot make the run's worktree: {$!.message.trim}";
        my @notes;
        my @setup = plan-setup($main, wt-parent => $w<path>.IO.parent, :@notes);
        self!emit(type => 'worktree-created', |(project => $_ with $h), path => $w<path>, branch => $branch,
                  base => %base<base>, head => %base<head> // Any,
                  setup => @setup.Array, |(setup_notes => @notes.Array if @notes));
    }
    self!ensure-tree($h)
}

#| Closes the chat processes this runner holds (`tako run` at a turn wait).
#| The sessions stay; the next message resumes them.
method close-chats() {
    .close(wait => 5) for $!chat-lock.protect({ my @c = %!chats.values; %!chats = (); @c });
}

method !live-chat(Str $id) {
    my $chat = $!chat-lock.protect({ %!chats{$id} }) // return Nil;
    $chat.alive ?? $chat !! Nil
}

#| The account of a chat's next turn (api.md §45.2 rows 1 and 2): what the
#| message sent, else its previous turn's; with that previous one as
#| `account-from`.
method !next-account(Str $id, %sent --> Hash) {
    my $before = self!block-account($id);
    %( account => %sent<account> // $before, account-from => $before )
}

#| The model and effort of a chat's next turn (api.md §24.1): what the
#| message sent (`sent`, its keys as given; an effort of null is none),
#| else the chat's current choice (`base`).
sub next-choice(%base, %sent --> Hash) {
    %( model  => %sent<model> // %base<model>,
       effort => (%sent<effort>:exists) ?? %sent<effort> !! %base<effort> )
}

#| A `block-continued` that begins a turn (reason `answer` or `chat`), with
#| the turn's `model_requested` and `effort_requested` (api.md §24.3) and
#| `account` (§45.4). When the account differs from the chat's previous
#| turn: `account_from` (the old id) and `transcript: "copy"` (§45.8).
method !turn-event(Str $id, $exec, Str $reason, Int $turn, Str $mode, Str $text, @attachments,
                   Str :$model!, :$effort, Str :$account!, Str :$account-from --> Hash) {
    my %e = type => 'block-continued', block => $id, :$exec, :$reason, message => $text // '',
            :$turn, :$mode, model_requested => $model, effort_requested => $effort // Nil, :$account,
            stream => self!file($id, $exec, 'stream.jsonl').lines.elems;
    if $account-from.defined && $account-from ne $account {
        %e<account_from> = $account-from;
        %e<transcript> = 'copy';
    }
    %e<tree> = $_ with try self!snap(self!where($id));
    %e<trees> = self!snaps if self!projects;
    %e<attachments> = @attachments.Array if @attachments;
    %e
}

#| The attachments E11 saved with the task (api.md §9.3, §10.2): they go to
#| every interactive stage that takes the task parameter, and that stage's
#| `block-started` names them. Once such a `block-started` is in the log,
#| it is the list, for later stages and executions too. Before it, they are
#| the files E11 left in attachments/: those no answer or turn names.
method !start-attachments(%node --> List) {
    my $task = (%!graph<parameters> // []).first({ .<kind> eq 'text' && !.<default>.defined })
        // return ();
    my &takes = { (.<inputs> // []).first({ .<ref> eq $task<name> }) };
    return () unless takes(%node);
    with $!log.events.first({
        .<type> eq 'block-started' && (.<turn>:exists) && takes(%!index{.<block>}<node> // {})
    }) { return (.<attachments> // []).List }
    my $folder = $!dir.add('attachments');
    return () unless $folder.d;
    my %named = $!log.events.grep({ .<type> eq any <human-answered block-continued> })
                    .map({ (.<attachments> // []).list }).flat.map(* => True);
    $folder.dir.map(*.basename).grep({ !%named{$_} }).sort({ .Int // 0, $_ }).List
}

#| The first message of a chat, written as the user would: the skill, the
#| tasks, each parameter's text as it is (empty ones left out), then the
#| other blocks' results under their names. No "how to end": a chat ends
#| when the user presses Done. For `solo` it is the task.
method !chat-message(%node, %p, @inputs --> Str) {
    my @parts;
    @parts.push: %p<name> if %p<skill>;
    @parts.push: $_ with %p<task>;
    @parts.push: $_ with %node<task>;
    my @results;
    for @inputs -> %in {
        if %!index{%in<name>.split('.').head}:exists { @results.push: %in }
        elsif %in<text>.trim { @parts.push: %in<text> }
    }
    @results.append: self!note-input(%node<id>);
    @parts.push: "# Inputs\n\n" ~ @results.map({ "## {.<heading> // .<name>}\n\n{.<text>}" }).join("\n\n") if @results;
    @parts.join("\n\n")
}

#| The note of E54 for block `id` as its last input (api.md §30.4), or
#| nothing: the text of the last `run-rewound` whose `from` is the block,
#| while no `block-finished` of it came since. Read from the log; an
#| `afresh` rebuilds the inputs, so it keeps the note.
method !note-input(Str $id --> List) {
    my @e = $!log.events;
    my $k = @e.first({ .<type> eq 'run-rewound' && (.<from> // '') eq $id }, :k, :end) // return ();
    return () if @e[$k ^.. *].first({ .<type> eq 'block-finished' && (.<block> // '') eq $id });
    my $text = @e[$k]<text>;
    $text ~~ Str && $text.trim ?? ({ name => 'Your note for this run again', :$text },) !! ()
}

#| Sends one message, starting the chat's process when it has none, then
#| drives the turn.
method !chat-turn(Str $id, $exec, Str $text, @attachments, Str $mode, Str :$how!) {
    self!open-chat($id, $exec, $text, @attachments, $mode, :$how)
        && self!drive-chat($id, $exec)
}

#| The chat's process in `mode` with the message sent. A live process
#| switches mode with `set_permission_mode` (verified 2026-11-26); when it
#| refuses, the process is ended and resumed in the new mode. A new model
#| or effort always ends it (api.md §24.4). Without a process, one is
#| started (`how`: fresh or resume). False, with the
#| turn ended, when no process could start.
method !open-chat(Str $id, $exec, Str $text, @attachments, Str $mode, Str :$how! is copy --> Bool) {
    my $chat = self!live-chat($id);
    # api.md §24.4: a new model or effort closes the process; the session
    # is resumed with the new flags (probed for --model on --resume).
    if $chat {
        my %l = self!launch($id, self!performer(%!index{$id}<node>, self.state));
        # api.md §45.8 step 3: another account closes the process, as a model change does.
        if $chat.model ne %l<model> || ($chat.effort // '') ne (%l<effort> // '')
           || ($chat.account<id> // 'default') ne self!block-account($id) {
            $chat.close(wait => 5);
            $!chat-lock.protect({ %!chats{$id}:delete if (%!chats{$id} // Any) === $chat });
            $chat = Nil;
        }
    }
    if $chat && $chat.mode ne $mode {
        my $r = $chat.control({ subtype => 'set_permission_mode', :$mode });
        if $r && ($r<subtype> // '') eq 'success' { $chat.mode = $mode }
        else { $chat.close(wait => 5); $chat = Nil }
    }
    my @files = @attachments.map({ $!dir.add("attachments/$_") });
    my $line = user-line($text, @files);
    unless $chat {
        # api.md §45.8 steps 4 to 6: the conversation is copied to the new
        # account's folder; when that fails, a fresh session with a recap.
        if $how eq 'resume' && (my $start = self.state<blocks>{$id}<turn-start> // {})<transcript> {
            with self!copy-conversation($id, $start) -> $why {
                my $to = $start<account>;
                self!emit(type => 'block-continued', block => $id, :$exec, reason => 'session-lost', resumed => False,
                          detail => "copying the conversation to $to failed: $why; started fresh with a recap");
                $line = self!recap-line($id, $exec, $line);
                $how = 'fresh';
            }
        }
        $chat = self!spawn-chat($id, $exec, $how, $mode, :$line);
        return False unless $chat;
    }
    $chat.send($line);
    True
}

#| Starts a chat process and keeps it; ends the turn (cannot-start) and
#| returns Nil when it does not start. `line` is the message the process
#| gets, kept for the session fallbacks.
method !spawn-chat(Str $id, $exec, Str $how, Str $mode, Str :$line!) {
    my %p = self!performer(%!index{$id}<node>, self.state);
    my %l = self!launch($id, %p);      # api.md §24.4: the chat's current choice, from the log
    my %framework = self!framework-flags;
    my $why = %p<error> // framework-missing(%framework);
    my %plugin = $why ?? {} !! self!plugin(%framework);
    $why //= %plugin<error>;
    my $where = self!where($id);
    $why //= self!ensure-tree($where);
    # api.md §45.2: the chat's account now; one no longer set up cannot start.
    my %account = launch-account(self!block-account($id), :$!home);
    $why //= %account<error>;
    # api.md §19.4: per other project `--add-dir` and its agents inline.
    my %projects = self!projects;
    my %agents = project-agents(%projects);
    # api.md §34.5: a conducted run's chat gets one inline agent per stage.
    if !$why && $id eq CONDUCTOR && self!conducted {
        my $stages = self!stage-agents;
        if $stages ~~ Failure { $why = $stages.exception.message; $stages.handled = True }
        else { %agents = |%agents, |$stages }
    }
    without $why {
        note "Tako: %plugin<note>" if %plugin<note> && !$!plugin-noted++;
        my $stream = self!file($id, $exec, 'stream.jsonl');
        my $mcp-config = self!mcp-file($stream, $where);
        my $chat = Tako::Claude::Chat.new(
            command => @!claude, cwd => self!tree($where), :$stream, :$mode, :$how, mcp-file => $mcp-config, :$!home, :%account,
            model => %l<model>, effort => %l<effort>,
            args => chat-args(session => self.state<blocks>{$id}<session>, :$how,
                              permission-mode => $mode,
                              performer-args => with-agents(%p<args>.list, %agents),
                              model => %l<model>, effort => %l<effort>, plugin-dir => %plugin<dir>, :$mcp-config,
                              plans-dir => self!plans-dir($where).absolute,
                              settings => merge-settings(self!read-rule($where), self!rule-settings),
                              :%framework, add-dirs => %projects.sort(*.key)».value));
        $why = $chat.start;
        try .unlink with $mcp-config if $why;
        unless $why {
            $!chat-lock.protect({ %!chats{$id} = $chat });
            $chat.first-line = $line;
            return $chat;
        }
    }
    self!emit(type => 'block-failed', block => $id, :$exec, class => 'cannot-start', detail => $why);
    self!end-turn($id, $exec, text => $why);
    Nil
}

#| The inline agents of a conducted run's stages (api.md §34.5), from
#| the frozen graph and parameters and the agent files of now; an agent
#| of another project is read from its main tree. A Failure names a
#| missing agent file.
method !stage-agents() {
    my %started = self!started;
    my %c = self!run-choice;
    stage-agents(%!graph, %started<parameters> // {}, (%started<skipped> // []).list,
                 repo-of => -> $h { $h.defined && (self!all-projects{$h}:exists) ?? self!main($h) !! $!project },
                 :$!home, model => %c<model>, effort => %c<effort>)
}

#| Waits for what ends or pauses the turn: a tool request (a `tool` wait,
#| unless an "always" answer of this chat covers it), the `result` line
#| (a `turn` wait), or the end of the process. No stream line for
#| `no-progress` seconds ends the process (R5; only while no wait is open).
method !drive-chat(Str $id, $exec) {
    my $check = now;
    loop {
        if now >= $check {      # folding the log is not free: twice a second
            return if self!stopped;
            $check = now + 0.5;
        }
        my $chat = $!chat-lock.protect({ %!chats{$id} })
            // return self!end-turn($id, $exec, text => "Claude's process for this chat is gone.");
        my $m = $chat.events.poll;
        without $m {
            if now - $chat.last > $!no-progress {
                $chat.kill;
                $!chat-lock.protect({ %!chats{$id}:delete });
                my $detail = "No line from Claude Code for $!no-progress seconds; its process was ended.";
                self!emit(type => 'block-failed', block => $id, :$exec, class => 'no-progress', :$detail);
                return self!end-turn($id, $exec, text => $detail);
            }
            sleep 0.02;
            next;
        }
        given $m<type> {
            when 'control_request' {
                my $req = $m<request> // {};
                if ($req<subtype> // '') eq 'can_use_tool' {
                    return if self!tool-request($id, $exec, $chat, $m);
                }
                else {      # nothing else is asked of Tako: say so, so Claude does not hang
                    $chat.send(to-json({ type => 'control_response',
                        response => { subtype => 'error', request_id => $m<request_id>,
                                      error => "Tako does not answer {$req<subtype> // 'this request'}." } },
                        :!pretty));
                }
            }
            when 'result' { return self!end-turn($id, $exec, result => $m) }
            when 'exit' {
                $!chat-lock.protect({ %!chats{$id}:delete if (%!chats{$id} // Any) === $chat });
                next if self!session-fallback($id, $exec, $chat);
                my $err = ($m<stderr> // '').trim;
                if says-not-logged-in($err) {      # api.md §45.10
                    my $detail = login-words(launch-account(self!block-account($id), :$!home));
                    self!emit(type => 'block-failed', block => $id, :$exec, class => 'cannot-start', :$detail);
                    return self!end-turn($id, $exec, text => $detail);
                }
                my $detail = "Claude's process ended without finishing the turn (exit {$m<exit> // '?'})"
                           ~ ($err ?? ": {$err.lines.head}" !! '.');
                self!emit(type => 'block-failed', block => $id, :$exec, class => 'process-died', :$detail);
                return self!end-turn($id, $exec, text => $detail);
            }
        }
    }
}

#| The two session fallbacks of runner.md §5 for a process that ended
#| before its first line: `--resume` on an id with no conversation starts
#| fresh with that id; `--session-id` on an id in use resumes it. True
#| when a new process took over the message.
method !session-fallback(Str $id, $exec, $chat --> Bool) {
    return False if $chat.inited || !$chat.first-line;
    my $err = $chat.stderr;
    my $how = $chat.how eq 'resume' && $err ~~ /'No conversation found'/ ?? 'fresh'
           !! $chat.how eq 'fresh' && $err ~~ /:i 'already in use'/      ?? 'resume'
           !! return False;
    my $line = $chat.first-line;
    if $how eq 'fresh' {
        # The session is lost: never silently. Say so in the log (a
        # correction is a new event), then give the new session a recap:
        # the chat's first message and the last reply, under 4,000 characters.
        self!emit(type => 'block-continued', block => $id, :$exec, reason => 'session-lost',
                  resumed => False, detail => 'session lost; started fresh');
        $line = self!recap-line($id, $exec, $line);
    }
    my $new = self!spawn-chat($id, $exec, $how, $chat.mode, :$line) // return False;
    $new.send($line);
    True
}

#| LINE (a `user` line) with the recap of a lost conversation in front:
#| the chat's first message and the last reply, 1,800 characters each.
method !recap-line(Str $id, $exec, Str $line --> Str) {
    my %node = %!index{$id}<node>;
    my %s = self.state;
    my %p = self!performer(%node, %s);
    my $first = self!chat-message(%node, %p, self!inputs(%node, %s));
    my @calls = split-calls(read-stream(self!file($id, $exec, 'stream.jsonl'))).map({ outcome-of($_) });
    my $reply = @calls.reverse.map(&reply-text).first(*.chars) // '';
    my &cut = -> $t, $n { $t.chars > $n ?? $t.substr(0, $n) ~ '…' !! $t };
    my $recap = "(Tako could not resume this chat's earlier conversation; this is a new session. A recap:)\n\n"
              ~ "The chat's first message was:\n\n{cut($first, 1800)}"
              ~ ($reply ?? "\n\nYour last reply was:\n\n{cut($reply, 1800)}" !! '');
    my %j = from-json($line);
    %j<message><content>.unshift: { type => 'text', text => $recap };
    to-json(%j, :!pretty)
}

#| api.md §45.8 step 4: copies the chat's transcript from the config
#| folder of `start.account_from` to that of `start.account` (START: the
#| turn's `block-continued`, already on disk). Nil, or why it failed.
method !copy-conversation(Str $id, %start --> Str) {
    my $session = self.state<blocks>{$id}<session> // return 'the chat has no session';
    my %to = launch-account(%start<account>, :$!home);
    return %to<error> if %to<error>;
    my $from = account-config-dir(%start<account_from>, :$!home);
    copy-transcript($session, $from, config-dir(%to, :$!home))
}

#| A `can_use_tool` request: allowed at once when an "always" answer of
#| this chat covers it (that answer is in the log), denied when Stop was
#| pressed this turn, else a `tool` wait. True when the drive must stop.
method !tool-request(Str $id, $exec, $chat, %m --> Bool) {
    my %req = %m<request>;
    my $tool = %req<tool_name> // '';
    my %input = %req<input> ~~ Associative ?? %req<input> !! {};
    $!chat-lock.protect: {
        my $b = self.state<blocks>{$id};
        if $b<interrupted> {
            $chat.send(permission-line(%m<request_id>, False, STOPPED));
            return False;
        }
        # Tool name, and for Bash the exact command: a rule never widens.
        # A question for the user (AskUserQuestion) is never allowed by one.
        my $asks = asks-user(%req);
        if !$asks && ($b<always> // []).first({
            .<tool> eq $tool
            && ($tool ne 'Bash' || (.<command> ~~ Str && %input<command> ~~ Str && .<command> eq %input<command>))
        }) {
            $chat.send(permission-line(%m<request_id>, True));
            return False;
        }
        my $plan = $tool eq 'ExitPlanMode';
        my %w = type => 'block-waiting', block => $id, :$exec, reason => 'tool',
                request => %m<request_id>, :$tool, input => cut-texts(%input),
                choices => ($plan || $asks ?? <allow deny> !! <allow always deny>).Array;
        %w<tool_use_id> = $_ with %req<tool_use_id>;     # the tool line the prompt belongs to
        # api.md §25.4: a subagent asks. Its type is in the `task_started`
        # line of the same stream file, written before this request was read.
        if %req<agent_id> ~~ Str {
            %w<subagent> = %req<agent_id>;
            my $started = read-stream(self!file($id, $exec, 'stream.jsonl')).first({
                (.<type> // '') eq 'system' && (.<subtype> // '') eq 'task_started'
                && (.<task_id> // '') eq %req<agent_id>
            });
            %w<subagent_type> = $_ with ($started // {})<subagent_type>;
        }
        my $text = $plan ?? %input<plan>
                !! $tool eq 'AskUserQuestion' && question-texts(%input) ?? question-texts(%input).join("\n")
                !! (%req<description> // %input<description>);
        %w<text> = $text if $text ~~ Str && $text.chars;
        self!emit(|%w);
    }
    True
}

#| The user's MCP servers for one process, in a 0600 file (Nil: none).
method !mcp-file(IO::Path $stream, $h?) {
    mcp-config-file(user-mcp-servers(:$!home, repo => self!main($h)), :$!home,
                    name => "{$!dir.basename}-{$stream.basename.subst(/'.stream.jsonl' $/, '')}")
}

#| An `AskUserQuestion` input as one line: each question with its option
#| labels, like `Which set? (Full / Minimal)`, joined by `; `.
sub questions-line($input --> Str) {
    $input<questions>.list.grep({ $_ ~~ Associative && .<question> ~~ Str }).map({
        my @labels = (.<options> ~~ Positional ?? .<options>.list !! ())
                     .grep(Associative).map(*<label>).grep(Str);
        .<question> ~ (@labels ?? " ({@labels.join(' / ')})" !! '')
    }).join('; ')
}

#| Any text over 8 KB in a tool's input, cut with `…` (api.md §10.1).
sub cut-texts($v) {
    given $v {
        when Associative { %( $v.kv.map(-> $k, $x { $k => cut-texts($x) }) ) }
        when Positional  { [ $v.map(&cut-texts) ] }
        when Str         { $v.encode.elems > 8192 ?? $v.substr(0, 8000) ~ '…' !! $v }
        default          { $v }
    }
}

#| Ends a turn: the turn's diff file, `block-failed` when the result is an
#| error that Stop did not cause, then `block-waiting` (`turn`) with the
#| turn's cost (the stream's total minus what the log already counts for
#| this execution), duration and tree. `text` says what went wrong.
method !end-turn(Str $id, $exec, :%result, Str :$text is copy) {
    my $b = self.state<blocks>{$id};
    my $turn = $b<turn> // 1;
    my $start = $b<turn-start> // {};
    my $where = self!where($id);
    my $after = try self!snap($where);
    with $start<tree> -> $before {
        with $after {
            with try tree-diff(self!tree($where), $before, $after) -> %d {
                self!file($id, $exec, "turn-$turn.diff").spurt(%d<diff>);
            }
        }
    }
    my %after-trees = self!projects ?? self!snaps !! {};
    self!project-diffs($id, $exec, ($start<trees> // {}).Hash, %after-trees, prefix => "turn-$turn.")
        if %after-trees;
    if %result && (%result<is_error> || (%result<subtype> // 'success') ne 'success') && !$b<interrupted> {
        my $class = (%result<subtype> // '') eq 'error_max_turns' ?? 'turn-limit' !! 'service';
        my $detail = (%result<errors> // []).join('; ') || %result<api_error_status> || %result<subtype> || 'error';
        my $unknown = unknown-model(%result);
        ($class, $detail) = 'cannot-start', $unknown if $unknown;      # api.md §24.4
        if result-not-logged-in(%result) {                              # api.md §45.10
            $unknown = login-words(launch-account(self!block-account($id), :$!home));
            ($class, $detail) = 'cannot-start', $unknown;
        }
        self!emit(type => 'block-failed', block => $id, :$exec, :$class, detail => ~$detail);
        $text //= $unknown // "The turn ended with an error: $detail";
    }
    # api.md §24.3: what Claude really ran this turn, from the turn's stream lines.
    my $file = self!file($id, $exec, 'stream.jsonl');
    my @turn-lines = $file.e ?? $file.lines.skip($start<stream> // 0).map({ try from-json($_) }).grep(Associative) !! ();
    my %w = type => 'block-waiting', block => $id, :$exec, reason => 'turn', :$turn,
            model => real-model(@turn-lines),
            cost => self!unrecorded-cost($id, $exec),
            duration => self!duration($start<time>), choices => <answer accept>.Array;
    %w<tree> = $_ with $after;
    %w<trees> = %after-trees if self!projects;
    with self!chat-verdicts($id) -> @v { %w<verdicts> = @v.Array if @v }
    if $b<session-lost> {      # api.md §10.3: a lost conversation is never silent
        %w<fresh> = True;
        $text //= "Claude lost the earlier conversation; it starts fresh from here.";
    }
    %w<text> = $_ with $text;
    my %e = $!chat-lock.protect: { self!emit(|%w) };
    record-cost(%w<cost>, :$!home, account => self!block-account($id)) if %e;      # api.md §23.2: the turn's cost
    self!reap-when-idle($id, $_) with %e<seq>;
    %e
}

#| A chat left on "your turn" for `chat-idle` seconds: its process is
#| ended (no event; the chat stays open and nothing shows). The next
#| message resumes the session. A tool request is never ended this way.
method !reap-when-idle(Str $id, Int $seq) {
    Promise.in($!chat-idle).then: {
        my $chat = $!chat-lock.protect: {
            my $b = self.state<blocks>{$id};
            $b && $b<wait> && $b<wait><seq> == $seq && !$b<answer>
                ?? (%!chats{$id}:delete) !! Nil
        };
        .close(wait => 10) with $chat;
    }
}

#| The cost of this execution's stream that no event counts yet.
method !unrecorded-cost(Str $id, $exec --> Real) {
    my $total = exec-totals(read-stream(self!file($id, $exec, 'stream.jsonl')))<cost>;
    my $counted = [+] $!log.events.grep({
        (.<block> // '') eq $id && (.<exec> // 0) == $exec
        && (.<type> eq 'block-finished' || (.<type> eq 'block-waiting' && (.<reason> // '') eq 'turn'))
    }).map({ .<cost> // 0 });
    max(0, (($total - $counted) * 1_000_000).round / 1_000_000)
}

#| The verdicts the user picks from at Done: only when the pipeline tests
#| the block (a `when` or `until` names it).
method !chat-verdicts(Str $id --> List) {
    return () unless %!index.values.first({
        my $n = .<node>;
        ($n<when> && $n<when><block> eq $id) || ($n<until> && $n<until><block> eq $id)
    });
    my %p = self!performer(%!index{$id}<node>, self.state);
    %p<verdicts>.List
}

#| The user's turn: `answer` begins the next turn, `accept` is Done.
method !answered-turn(Str $id, $exec, %answer, %s) {
    my $b = %s<blocks>{$id};
    return self!chat-done($id, $exec, %answer, $b) if %answer<choice> eq 'accept';
    my $mode = %answer<mode> // $b<mode> // 'manual';
    my @attachments = (%answer<attachments> // []).list;
    my $text = %answer<text> // '';
    my %base = self!launch($id, self!performer(%!index{$id}<node>, %s));
    my %sent = <model effort account>.grep({ %answer{$_}:exists }).map({ $_ => %answer{$_} });
    self!emit(|self!turn-event($id, $exec, 'answer', ($b<turn> // 1) + 1, $mode, $text, @attachments,
                               |next-choice(%base, %sent), |self!next-account($id, %sent)));
    self!chat-turn($id, $exec, $text, @attachments, $mode, how => 'resume');
}

#| The user's answer to a tool request: `block-continued`, then the
#| `control_response`. A new mode is set first, so an approved plan is
#| carried out in it (`manual` unless the answer names one).
method !answered-tool(Str $id, $exec, %answer, %wait) {
    my $choice = %answer<choice>;
    my $mode = %answer<mode>;
    $mode //= 'manual' if %wait<tool> eq 'ExitPlanMode' && $choice eq 'allow';
    my %e = type => 'block-continued', block => $id, :$exec, reason => $choice;
    %e<mode> = $_ with $mode;
    %e<message> = $_ with %answer<text>;
    self!emit(|%e);
    my $chat = self!live-chat($id);
    unless $chat {
        my $detail = "Claude's process for this chat is gone; the tool request was not answered.";
        self!emit(type => 'block-failed', block => $id, :$exec, class => 'process-died', :$detail);
        return self!end-turn($id, $exec, text => "$detail Send a message to go on.");
    }
    if $choice eq 'deny' {
        $chat.send(permission-line(%wait<request>, False, %answer<text> // Str));
    }
    else {
        if $mode.defined && $mode ne $chat.mode {
            my $r = $chat.control({ subtype => 'set_permission_mode', :$mode });
            $chat.mode = $mode if $r && ($r<subtype> // '') eq 'success';
        }
        my %updated-input = (%wait<tool> // '') eq 'AskUserQuestion' && %answer<answers> ~~ Associative
            ?? answered-input(self!request-input($id, $exec, %wait), %answer<answers>) !! {};
        $chat.send(permission-line(%wait<request>, True, :%updated-input));
    }
    self!drive-chat($id, $exec);
}

#| The tool input of the request a `tool` wait answers, as Claude sent
#| it: from its `control_request` line in the stream file (the wait's
#| `input` may be cut, §10.1); the wait's `input` if the line is not found.
method !request-input(Str $id, $exec, %wait --> Hash) {
    my $line = read-stream(self!file($id, $exec, 'stream.jsonl')).reverse.first({
        (.<type> // '') eq 'control_request' && (.<request_id> // '') eq %wait<request>
    });
    my $input = $line && $line<request> ~~ Associative ?? $line<request><input> !! Nil;
    $input ~~ Associative ?? $input.Hash !! (%wait<input> ~~ Associative ?? %wait<input>.Hash !! {})
}

#| Done: the process ends (input closed), then the output (the last
#| turn's reply) and the whole execution's diff are written, then
#| `block-finished` with the user's verdict.
method !chat-done(Str $id, $exec, %answer, $b) {
    .close for $!chat-lock.protect({ %!chats{$id}:delete }) // ();
    my @lines = read-stream(self!file($id, $exec, 'stream.jsonl'));
    my @calls = split-calls(@lines).map({ outcome-of($_) });
    self!file($id, $exec, 'output.md').spurt(@calls.reverse.map(&reply-text).first(*.chars) // '');
    my @files;
    my $where = self!where($id);
    with $b<tree> -> $before {
        with try tree-diff(self!tree($where), $before, self!snap($where)) -> %d {
            self!file($id, $exec, 'diff').spurt(%d<diff>);
            @files = %d<files>.list;
        }
        else {
            self!file($id, $exec, 'diff').spurt("Diff unavailable: the working tree recorded at the "
                ~ "start ($before) could not be compared: {$!.message.trim}\n");
        }
    }
    my %e = type => 'block-finished', block => $id, :$exec,
            duration => self!duration($b<chat-started> // $b<started>), files => @files.Array;
    %e<project_files> = self!project-diffs($id, $exec, ($b<trees> // {}).Hash, self!snaps) if self!projects;
    %e<verdict> = $_ with %answer<verdict>;
    my $cost = self!unrecorded-cost($id, $exec);
    %e<cost> = $cost if $cost > 0;
    my %w = self!emit(|%e);
    record-cost($cost, :$!home, account => self!block-account($id)) if %w;         # api.md §23.2
    %w
}

#| Saves attachments (`{name, type, bytes}`) to `<dir>/attachments/` as
#| `<n>-<name>` (api.md §10.2): `n` counts up per run, characters other
#| than letters, digits, `.`, `-`, `_` become `-`, and a name whose
#| extension does not give its type gets one, so the type can always be
#| read from the name. Returns the names.
sub save-attachments(IO::Path $dir, @files --> List) is export {
    my $folder = $dir.add('attachments');
    $folder.mkdir;
    my $n = ($folder.dir.map({ .basename ~~ /^ (\d+) '-' / ?? +$0 !! 0 }).max max 0);
    eager attachment-names(@files, from => $n).kv.map(-> $i, $file {
        $folder.add($file).spurt(@files[$i]<bytes>);
        $file
    }).List
}

#| The names `save-attachments` gives `files` in a folder whose highest
#| number is `from`. Pure, so E11 can name them before writing anything.
sub attachment-names(@files, Int :$from = 0 --> List) is export {
    my $n = $from;
    @files.map(-> %f {
        my $name = (%f<name> // 'file').subst(/<-[a..zA..Z0..9._-]>/, '-', :g);
        $name = 'file' unless $name.chars;
        # A file name has at most 255 bytes: keep the start and the extension.
        if $name.chars > 100 {
            my $ext = $name.IO.extension.substr(0, 10);
            $name = $name.substr(0, 90) ~ ($ext ?? ".$ext" !! '');
        }
        my %ext = 'image/png' => 'png', 'image/jpeg' => 'jpg', 'image/gif' => 'gif',
                  'image/webp' => 'webp', 'application/pdf' => 'pdf';
        with %ext{%f<type> // ''} -> $ext {
            $name ~= ".$ext" unless (attachment-type($name) // '') eq %f<type>;
        }
        "{++$n}-$name"
    }).List
}

# --- Files and helpers ----------------------------------------------------------

#| blocks/<id>.<exec>.<suffix>; a `/` in an id (inside a `use`) becomes `--`,
#| which no name can contain.
method !file(Str $id, $exec, Str $suffix --> IO::Path) {
    $!dir.add("blocks/{$id.subst('/', '--', :g)}.$exec.$suffix")
}

method !read(Str $id, $exec, Str $suffix --> Str) {
    my $f = self!file($id, $exec, $suffix);
    $f.e ?? $f.slurp !! ''
}

method !duration($since --> Int) {
    $since ?? (time - DateTime.new($since).posix) !! 0
}

#| A `run` command through the platform's shell, its output to `out`.
#| No output line for `no-progress` seconds ends it.
sub shell-run(Str $command, IO::Path :$cwd!, IO::Path :$out!, Real :$no-progress!,
               :&started = -> $ { True } --> Hash) {
    my @shell = $*DISTRO.is-win ?? ('cmd', '/c', $command) !! (tool-path('sh'), '-c', $command);
    my $proc = Proc::Async.new(:w, |@shell);
    return %( error => 'Stopped before it started', class => 'cannot-start' ) unless started($proc);
    my $fh = $out.open(:w);
    LEAVE { $fh.close }
    my %r;
    my $last = now;
    try {
        react {
            whenever $proc.stdout.merge($proc.stderr) -> $chunk {
                $fh.print($chunk); $fh.flush; $last = now;
            }
            whenever $proc.ready { $proc.close-stdin }
            whenever $proc.start(:$cwd) { %r<exit> = .exitcode; done }
            whenever Supply.interval(min($no-progress / 4, 5)) {
                if !%r<error> && now - $last > $no-progress {
                    %r<error> = "No output for $no-progress seconds";
                    %r<class> = 'no-progress';
                    $proc.kill(SIGKILL);
                    done;   # a child of the shell may hold the output open
                }
            }
        }
        CATCH { default { %r<error> //= "Cannot start the shell: {.message}"; %r<class> //= 'cannot-start' } }
    }
    %r
}

#| The Claude Code processes Tako started on a session that are still
#| running; Nil when they cannot be listed (Windows, or `ps` failed). Only a headless call as Tako makes it counts: the
#| executable, `--output-format stream-json`, `--permission-prompts none` (a
#| stage) or `--permission-prompt-tool stdio` (a chat), and
#| the session id after `--session-id` or `--resume`. The human's own
#| `claude --resume <id>` in a terminal is never matched.
sub session-processes(Str $session, Str $executable --> List) {
    return Nil if $*DISTRO.is-win;
    my $ps = try run tool-path('ps'), '-ww', '-A', '-o', 'pid=,args=', :out, :err;
    return Nil unless $ps.defined;
    my $out = $ps.out.slurp(:close);
    $ps.err.slurp(:close);
    return Nil unless $ps.exitcode == 0;
    $out.lines
        .map({ .trim.split(/\s+/, 2).List })
        .grep(-> ($pid, $args = '') {
            $args.contains($executable)
            && $args.contains('--output-format stream-json')
            && ($args.contains('--permission-prompts none') || $args.contains('--permission-prompt-tool stdio'))
            && ($args.contains("--session-id $session") || $args.contains("--resume $session"))
        })
        .map(*[0].Int).grep(* != $*PID).List
}

#| Ends a process and all its descendants (a `run` block's shell and what
#| it started), and returns when they are gone. The tree is frozen before
#| any dies (a child whose parent died is no longer found by it), so no
#| shell runs its next command when its child dies first. Each process is
#| frozen before its children are listed: a process still running while
#| the list is made could start a child that is never found. The listing
#| repeats until it finds no new child; then TERM goes to all.
sub end-tree(Int $pid) {
    if $*DISTRO.is-win {
        my $p = run 'taskkill', '/T', '/F', '/PID', ~$pid, :out, :err;
        $p.out.slurp(:close); $p.err.slurp(:close);
        return;
    }
    my @tree;
    my @new = ~$pid;
    while @new {
        run(tool-path('kill'), '-STOP', |@new, :out, :err).exitcode;
        @tree.append: @new;
        my %kids;
        with try run tool-path('ps'), '-A', '-o', 'pid=,ppid=', :out, :err -> $ps {
            my $out = $ps.out.slurp(:close);
            $ps.err.slurp(:close);
            %kids{.[1]}.push: .[0] for $out.lines».words.grep(*.elems == 2);
        }
        my $known = @tree.Set;
        @new = @tree.map({ (%kids{$_} // ()).list }).flat.grep(* ∉ $known).unique;
    }
    run(tool-path('kill'), "-$_", |@tree, :out, :err).exitcode for <TERM CONT>;
    end-processes(@tree);
}

#| Ends processes with TERM, then KILL after five seconds, and returns
#| when they are gone, so a resumed session never has two writers.
sub end-processes(@pids) {
    return unless @pids;
    my $kill = tool-path('kill');
    my &alive = { @pids.grep({ run($kill, '-0', ~$_, :err).exitcode == 0 }) };
    run($kill, '-TERM', ~$_, :err).exitcode for @pids;
    for ^50 { last unless alive(); sleep 0.1 }
    run($kill, '-KILL', ~$_, :err).exitcode for alive();
}
