#| Events -> state, as a pure fold (docs/runner.md §4, docs/api.md §6).
#| Nothing here reads files or starts processes: the same input always
#| gives the same state. The runner, recovery and the API all use this.
unit module Tako::State;
use Tako::Conductor;

# --- The stage graph --------------------------------------------------------

#| Every block of the graph by id, nested ones too, each with `parent`
#| (the id of the enclosing loop, parallel or use, or Nil).
sub graph-index(%graph --> Hash) is export {
    my %index;
    sub visit(@blocks, $parent) {
        for @blocks -> %block {
            %index{%block<id>} = { node => %block, :$parent };
            visit(%block<children> // [], %block<id>);
        }
    }
    visit(%graph<blocks> // [], Nil);
    %index
}

#| The ids of every block inside a container, at any depth.
sub descendants(%index, Str $id --> List) is export {
    my @out;
    for (%index{$id}<node><children> // []).list -> %child {
        @out.push: %child<id>;
        @out.append: descendants(%index, %child<id>);
    }
    @out.List
}

#| The ids of the containers around a block, innermost first.
sub ancestors(%index, Str $id --> List) is export {
    my @out;
    my $at = %index{$id}<parent>;
    while $at.defined {
        @out.push: $at;
        $at = %index{$at}<parent>;
    }
    @out.List
}

sub is-container(%node --> Bool) is export {
    %node<kind> ∈ <loop parallel use>
}

# --- The fold ---------------------------------------------------------------

#| Whether the log is of a run Claude conducts (api.md §34.4): its
#| `run-started` names a `conductor_prompt`. An imported run says
#| `conductor: "session"` too, but has no prompt and no chat to run.
sub conducted(@events --> Bool) is export {
    so (@events.first({ (.<type> // '') eq 'run-started' }) // {})<conductor_prompt>
}

#| The event types that do not start a run (api.md §17.1, §27.1): a log
#| holding only these is a `ready` run, which recovery never takes up and
#| E4 may still start. The one list on the Raku side; the web side's
#| `movesRun` (web/src/fold.ts) tests against the same fixture,
#| web/fixtures/not-a-start.json. `run-status` since api.md §42.2;
#| `run-priority` and `run-todo` since §48.2.
constant @NOT-A-START is export = <run-archived run-restored run-renamed run-status run-priority run-todo>;

#| The event types that are not activity (api.md §27.1, §42.2, §48.2):
#| they never set `updated`, so age, list order and auto-archive stay.
constant @NOT-ACTIVITY = <run-renamed run-status run-priority run-todo>;

#| The levels of a priority (api.md §48.1), highest first.
constant @PRIORITIES is export = <high medium low>;

#| One `run-todo` folded into `@todos` (each `{id, text, done}`, in order;
#| api.md §48.2). `%ids` holds every id an `add` used, so a deleted id is
#| never added again. An op on an unknown id, an `add` of a used id, a
#| `move` after an unknown id or itself: skipped, so a hand-edited log never
#| breaks the run.
sub todo-op(@todos, %ids, %e --> Nil) is export {
    my $id = %e<todo>;
    return unless $id ~~ Str;
    my $k = @todos.first(*<id> eq $id, :k);
    given %e<op> // '' {
        when 'add' {
            return if %ids{$id} || %e<text> !~~ Str;
            %ids{$id} = True;
            @todos.push: %( :$id, text => %e<text>, done => False );
        }
        when 'edit'    { @todos[$k]<text> = %e<text> if $k.defined && %e<text> ~~ Str }
        when 'check'   { @todos[$k]<done> = True  if $k.defined }
        when 'uncheck' { @todos[$k]<done> = False if $k.defined }
        when 'delete'  { @todos.splice($k, 1) if $k.defined }
        when 'move' {
            return without $k;
            my $after = %e<after>;
            return if $after.defined && ($after !~~ Str || $after eq $id || !@todos.first(*<id> eq $after));
            my $t = @todos.splice($k, 1)[0];
            my $at = $after.defined ?? @todos.first(*<id> eq $after, :k) + 1 !! 0;
            @todos.splice($at, 0, $t);
        }
    }
}

#| Whether the event starts a run: any type but those of @NOT-A-START.
sub moves-run(%e --> Bool) is export { (%e<type> // '') ∉ @NOT-A-START }

#| api.md §24.5: the model and effort a launch asked for, from a
#| `block-started` or a turn-starting `block-continued`; the real model of
#| the turn before is cleared. Runs from before have none (Nil).
sub choice-from(%e, $b) {
    $b<model_requested>  = %e<model_requested>  // Nil;
    $b<effort_requested> = %e<effort_requested> // Nil;
    $b<model>:delete;
}

sub fresh-block(--> Hash) {
    { state => 'pending', exec => 0, failures => [], cost => 0 }
}

#| What `loop-round` gives a block inside its loop, and `run-rewound` each
#| block it names (api.md §30.1 rule 1): `pending`, wait, answer, failures
#| and an open chat cleared; `exec` and `cost` kept. A container (no
#| execution of its own) also loses `round` and `finished`: a loop starts
#| its rounds again. A stage keeps `finished`, so a `?` input hands on its
#| last result. Needs no graph (E33's memo folds without one).
sub back-to-pending($c) {
    $c<state>    = 'pending';
    $c<failures> = [];
    $c<wait>:delete; $c<answer>:delete;
    $c<chat> = False; $c<interrupted>:delete;
    unless $c<exec> { $c<round>:delete; $c<finished>:delete }
}

#| How the run has ended: `finished`, `stopped`, or Nil while it is open
#| (runner.md §4, api.md §30.1). The one rule of every place that asks: the
#| last of `run-finished`, `run-stopped` and `run-rewound` decides, and a
#| `block-continued` after `run-finished` opens the run again (E16).
sub run-ending(@events --> Str) is export {
    my $ending = Str;
    for @events {
        given .<type> // '' {
            when 'run-finished'    { $ending = 'finished' }
            when 'run-stopped'     { $ending = 'stopped' }
            when 'run-rewound'     { $ending = Str }
            when 'block-continued' { $ending = Str if ($ending // '') eq 'finished' }
        }
    }
    $ending
}

#| The state of a run: `run` (ready, running, waiting, paused, finished,
#| stopped), `blocks` (id -> the block's own record plus `state`), and what
#| `run-started` said (`parameters`, `pipeline`, and `imported` for a run
#| imported from a Claude Code session, api.md §8).
#|
#| A block record: `state`; `exec`, `session`, `round`, `tree` (and
#| `trees`, handle -> tree of the run's other projects), `started`
#| of the current execution; `wait` (the open `block-waiting` event) and
#| `answer` (the `human-answered` for it, if any); `failures` (classes of
#| `block-failed` since the execution began or the human last answered);
#| `finished` (the last `block-finished`, kept across loop rounds so later
#| rounds can hand it on); `question` (the last question asked); `cost`
#| (finished executions plus chat turns); `model_requested`,
#| `effort_requested` and `model` (api.md §24.5).
#|
#| `waiting` lists the graph's blocks with an open wait; `waits` every open
#| wait as `{block, reason, tool}`, in block id order (api.md §15.1).
#|
#| A chat (api.md §10): `chat` is True while the execution is one (an
#| interactive stage's `block-started` with `turn`, or a `block-continued`
#| with reason `chat`) until its `block-finished`; `turn`, `mode`,
#| `turn-start` (the event that began the turn), `chat-started` (time),
#| `interrupted` (Stop pressed this turn) and `always` (the chat's
#| "always" rules: `tool`, and `command` for Bash). `%out<chat-working>`
#| is the block id of a chat whose turn works or whose tool request waits.
#|
#| `worktrees` (api.md §11.3, §19.11): one entry per `worktree-created`,
#| home first, then in the order they were made; each `project` (the handle,
#| Nil for home), `path`, `branch`, `base`, `end`, `files`, `state` (open,
#| committed, merged, discarded), `removed` and `failed` (`{step, detail}`
#| or Nil). An entry is open until a `worktree-committed` of its project
#| follows the last event of a block that works in that project (a block
#| works where its `block-started` says: `project`, else home).
#| `worktree` is the home entry, Nil for a run in the main tree.
#|
#| `projects` (api.md §19.2): handle -> path of every other project the
#| run works in; absent for a run in one repository.
#|
#| `budget` (api.md §23.4): the budget in force, `run-started`'s replaced by
#| every later `run-resumed` that has `budget`; Nil for none. `pause`: Nil
#| unless the run is paused; then `{reason: "budget", reached, budget,
#| resumes_at}` or `{reason: "daily-budget", reached, resumes_at}` (api.md
#| §32.5) from the last `run-paused`, or `{reason: "you"}` after E6;
#| `pause-seq` is that event's seq. `daily_budget` (api.md §32.6): False
#| when the last `daily_budget` of run-started and run-resumed is false
#| (the run skips the daily check); else True.
#|
#| `ticket` (api.md §26.7): the last `run-ticket`'s ticket (null unpins),
#| else `run-started.ticket`, else Nil.
#|
#| `schedule` (api.md §44.5): `run-started.schedule` (`{id, when}`), else Nil.
#|
#| `account` (api.md §45.2): `run-started.account` (`{id, from}`), else Nil
#| (a run from before ran on `default`). A block's `account` is the id of
#| its last `block-started` or turn-starting `block-continued` that names
#| one. `account-in-use` (§45.5): the newest of those, else the run's,
#| else `default`.
#|
#| `name` (api.md §27.1): the last `run-renamed`'s name (null goes back to
#| the default), else Nil. It changes no state and does not set
#| `updated` (a rename is not activity).
#|
#| `status` (api.md §42.2): the last `run-status` as `{id, label, end,
#| note, at}` (`at` its time), or Nil when there is none or its `status`
#| is null. Its `label` and `end` are as they were when it was set: the
#| fold never reads the list. Not activity: it does not set `updated`.
#|
#| `priority` (api.md §48.2): the last `run-priority` as `{level, from,
#| at}` (`from` "pipeline" on the copy at start, else Nil), or Nil. `todos`:
#| the list folded from `run-todo` (todo-op), `todo-ids` every id an `add`
#| used. Neither is activity, neither starts a run.
#|
#| `archived` (api.md §17.1): Nil, or `{at, by}` for a run in History. The
#| last `run-archived` or `run-restored` decides (`by` user); without
#| either, a run with nothing left to do and no status, or its last one
#| (`end`, §42.3), is in History (`by` auto, `at` = the later of `updated`
#| and the status's `at`). Neither event changes the run's state.
sub fold(%graph, @events --> Hash) is export {
    my %index = graph-index(%graph);
    # api.md §34.4: a run Claude conducts has one more block, its chat
    # `conductor`; the pipeline's blocks keep only what events say of them.
    %index{CONDUCTOR} //= { node => conductor-node(), parent => Nil } if conducted(@events);
    my %blocks = %index.keys.map({ $_ => fresh-block() });
    my %run = state => 'ready', paused => False, final => Nil;
    my %out = :%blocks;
    # The worktrees (api.md §11.3, §19.11), by project ('' for home): each
    # entry with its phase, the index of its last commit and of the last
    # event of a block that works in its project.
    my (%wts, @wt-order, %phase, %committed-at, %last-block, %where);
    # History (api.md §17.1): the last run-archived / run-restored, if any.
    my ($marked, $mark) = False, Nil;
    my $in-use = Str;                   # api.md §45.5: the account of the newest launch
    my (@todos, %todo-ids);             # api.md §48.2: the list, and every id an `add` used

    for @events.kv -> $i, %e {
        my $id = %e<block>;
        if $id.defined {
            %where{$id} = %e<project> // '' if %e<type> eq 'block-started';
            %last-block{%where{$id} // ''} = $i;
        }
        # api.md §30.1 rule 4: a rewind counts as a block event, so the
        # worktree is open until a new `worktree-committed`.
        if %e<type> eq 'run-rewound' { %last-block{$_} = $i for ('', |%wts.keys) }
        my $wk = %e<type>.starts-with('worktree-') ?? (%e<project> // '') !! '';
        my $wt = %wts{$wk};
        my $b = $id.defined ?? (%blocks{$id} //= fresh-block()) !! Nil;
        given %e<type> {
            when 'run-started' {
                %run<state> = 'running';
                %out<parameters> = %e<parameters> // {};
                %out<pipeline>   = %e<pipeline>;
                %out<started>    = %e<time>;
                %out<imported>   = %e<imported> if %e<imported>:exists;
                # api.md §19.2: the other projects the run works in, handle -> path.
                %out<projects>   = %e<projects> if %e<projects> ~~ Associative;
                # api.md §23.4: the budget as given; absent: none.
                %out<budget>     = %e<budget> ~~ Associative ?? %e<budget> !! Nil;
                # api.md §32.6: false exempts the run from the daily check; absent: checked.
                %out<daily_budget> = %e<daily_budget> ~~ Bool ?? %e<daily_budget> !! True;
                # api.md §24.2: this run's model and effort per block; absent: none.
                %out<stages>     = %e<stages> if %e<stages> ~~ Associative;
                # api.md §26.7: the ticket pinned at the start; absent: none.
                %out<ticket>     = %e<ticket> ~~ Associative ?? %e<ticket> !! Nil;
                # api.md §44.5: the schedule that started the run, {id, when}; absent: none.
                %out<schedule>   = %e<schedule> ~~ Associative ?? %e<schedule> !! Nil;
                # api.md §45.2: the run's account, frozen; absent: default.
                %out<account>    = %e<account> ~~ Associative ?? %e<account> !! Nil;
            }
            when 'block-started' {
                $b<state>    = 'running';
                $b<exec>     = %e<exec>;
                $b<session>  = %e<session>;
                $b<round>    = %e<round>;
                $b<project>  = %e<project> // Nil;    # api.md §19.11: the handle, Nil for home
                $b<tree>     = %e<tree>;
                $b<trees>    = %e<trees> // {};    # api.md §19.6: handle -> tree
                $b<started>  = %e<time>;
                $b<failures> = [];
                $b<wait>:delete; $b<answer>:delete;
                $b<chat>   = %e<turn>:exists;
                $b<always> = [];
                $b<turn>:delete; $b<mode>:delete; $b<interrupted>:delete;
                choice-from(%e, $b);
                $b<account> = %e<account> // Nil;
                $in-use = $_ with %e<account>;
                # A loop's round is 1 from its first start on (fold.ts does the same).
                for ancestors(%index, $id).grep({ %index{$_}<node><kind> eq 'loop' }) -> $loop {
                    %blocks{$loop}<round> //= 1;
                }
                if $b<chat> {
                    $b<turn> = %e<turn>; $b<mode> = %e<mode>;
                    $b<turn-start> = %e; $b<chat-started> = %e<time>;
                }
            }
            when 'block-continued' {
                $b<state> = 'running';
                $b<wait>:delete; $b<answer>:delete;
                if (%e<reason> // '') eq 'chat' {
                    $b<chat> = True; $b<always> = []; $b<chat-started> = %e<time>;
                }
                if %e<turn>:exists {
                    $b<turn> = %e<turn>; $b<turn-start> = %e; $b<interrupted>:delete;
                    $b<session-lost>:delete;
                    if %e<model_requested>:exists { choice-from(%e, $b) } else { $b<model>:delete }
                    with %e<account> { $b<account> = $_; $in-use = $_ }
                }
                $b<mode> = %e<mode> if %e<mode>:exists;
                # The session could not be resumed and started fresh (this turn).
                $b<session-lost> = True if (%e<resumed>:exists) && !%e<resumed>;
                # A finished stage continued as a chat opens the run again (E16).
                %run<final> = Nil if (%run<final> // '') eq 'finished';
            }
            when 'block-interrupted' {
                $b<interrupted> = True;
                # An open tool request is denied. One the user answered already
                # keeps its answer: the runner sends that one, never both.
                if $b<wait> && ($b<wait><reason> // '') eq 'tool' && !$b<answer> {
                    $b<state> = 'running';
                    $b<wait>:delete; $b<answer>:delete;
                }
            }
            when 'block-failed' {
                $b<failures>.push: %e<class>;
            }
            when 'block-waiting' {
                $b<state> = 'waiting';
                $b<wait>  = %e;
                $b<answer>:delete;
                $b<question> = %e<text> if (%e<reason> // '') eq 'question';
                $b<cost>    += %e<cost> // 0 if (%e<reason> // '') eq 'turn';
                $b<model>    = %e<model> if %e<model>:exists;
            }
            when 'human-answered' {
                if $b<wait> && ($b<wait><reason> // '') eq 'tool' && %e<choice> eq 'always' {
                    my %rule = tool => $b<wait><tool>;
                    %rule<command> = $b<wait><input><command>
                        if %rule<tool> eq 'Bash' && $b<wait><input> ~~ Associative;
                    ($b<always> //= []).push: %rule;
                }
                $b<answer>   = %e;
                $b<failures> = [];
            }
            when 'block-finished' {
                $b<state>    = 'done';
                $b<finished> = %e;
                $b<cost>    += %e<cost> // 0;
                $b<model>    = %e<model> if %e<model>:exists;
                $b<chat>     = False;
                $b<wait>:delete; $b<answer>:delete;
            }
            when 'block-skipped' {
                $b<state> = 'skipped';
                $b<switched-off> = True if (%e<reason> // '') eq 'switched off';
                $b<wait>:delete; $b<answer>:delete;
            }
            when 'loop-round' {
                $b<round> = %e<round>;
                $b<state> = 'pending';
                $b<wait>:delete; $b<answer>:delete;
                for descendants(%index, $id) -> $d {
                    my $c = %blocks{$d};
                    next if $c<switched-off>;     # stays skipped in every round
                    back-to-pending($c);
                }
            }
            # E54 (api.md §30.1): the named blocks go back to pending, the
            # run opens again and a pause is over. The server computed the list.
            when 'run-rewound' {
                back-to-pending(%blocks{$_} //= fresh-block()) for (%e<blocks> // []).list;
                %run<final>  = Nil;
                %run<paused> = False;
            }
            when 'run-paused'   { %run<paused> = True; %run<pause> = %e }
            when 'run-resumed'  {
                %run<paused> = False;
                # api.md §23.4: a resume with `budget` replaces the one in force.
                %out<budget> = %e<budget> ~~ Associative ?? %e<budget> !! Nil if %e<budget>:exists;
                # api.md §32.6: the last `daily_budget` of run-started and run-resumed.
                %out<daily_budget> = %e<daily_budget> if %e<daily_budget> ~~ Bool;
            }
            when 'run-stopped'  { %run<final>  = 'stopped'  }
            when 'run-finished' { %run<final>  = 'finished' }
            when 'worktree-created' {
                @wt-order.push: $wk unless %wts{$wk}:exists;
                %wts{$wk} = %( project => %e<project> // Nil, path => %e<path>, branch => %e<branch>,
                               base => %e<base>, end => Nil, files => [], state => 'open',
                               removed => False, failed => Nil );
                %phase{$wk} = Nil; %committed-at{$wk} = -1;
            }
            when 'worktree-committed' {
                if $wt {
                    $wt<end> = %e<commit>; $wt<files> = (%e<files> // []).Array;
                    %phase{$wk} = 'committed'; %committed-at{$wk} = $i;
                }
            }
            when 'worktree-merged' | 'worktree-discarded' {
                if $wt { %phase{$wk} = %e<type>.substr(9); $wt<failed> = Nil }
            }
            when 'worktree-removed' { $wt<removed> = True if $wt }
            when 'worktree-failed' {
                if $wt {
                    $wt<failed> = %( step => %e<step>, detail => %e<detail> );
                    %phase{$wk} = 'committed' if (%e<step> // '') eq 'merge';
                }
            }
            when 'run-ticket'   { %out<ticket> = %e<ticket> ~~ Associative ?? %e<ticket> !! Nil }   # null unpins
            when 'run-renamed'  { %out<name> = %e<name> ~~ Str ?? %e<name> !! Nil }               # null: the default
            # api.md §42.2: label and end frozen in the event; null clears.
            when 'run-status' {
                %out<status> = %e<status> ~~ Str
                    ?? %( id => %e<status>, label => %e<label> // Any, end => so(%e<end>),
                          note => %e<note> ~~ Str ?? %e<note> !! Any, at => %e<time> )
                    !! Nil;
            }
            # api.md §48.2: the last one wins; null clears.
            when 'run-priority' {
                %out<priority> = %e<priority> ~~ Str && %e<priority> eq any(@PRIORITIES)
                    ?? %( level => %e<priority>, from => %e<from> ~~ Str ?? %e<from> !! Any, at => %e<time> )
                    !! Nil;
            }
            when 'run-todo' { todo-op(@todos, %todo-ids, %e) }
            when 'run-archived' { $marked = True; $mark = %( at => %e<time>, by => 'user' ) }
            when 'run-restored' { $marked = True; $mark = Nil }
            # limit-wait and recovered change no state.
        }
        # A rename, a status, a priority or a to-do is not activity (api.md
        # §27.1, §42.2, §48.2): age, order and auto-archive stay.
        %out<updated> = %e<time> unless %e<type> eq any(@NOT-ACTIVITY);
    }

    # Containers take their state from their own events and their children.
    sub derive(%node) {
        my $b = %blocks{%node<id>};
        return $b<state> unless is-container(%node);
        my @child = (%node<children> // []).map({ derive($_) });
        $b<state> = do {
            if    $b<state> eq 'skipped' | 'waiting' { $b<state> }
            elsif @child.grep('waiting')             { 'waiting' }
            elsif @child.grep('running')             { 'running' }
            elsif @child && !@child.grep({ $_ ne 'done' && $_ ne 'skipped' }) { 'done' }
            elsif $b<state> eq 'done'                { 'done' }
            else                                     { 'pending' }
        };
        $b<state>
    }
    derive($_) for (%graph<blocks> // []).list;
    derive(%index{CONDUCTOR}<node>) if %index{CONDUCTOR}:exists;

    # After run-stopped, what was still running or waiting shows as stopped
    # (api.md §6; display only, no event per block).
    if (%run<final> // '') eq 'stopped' {
        for %blocks.values -> $b {
            $b<state> = 'stopped' if $b<state> eq 'running' | 'waiting';
        }
    }

    my @states = %blocks.values.map(*<state>);
    %out<run> = do {
        # `ready`: no event that starts a run (api.md §17.1, §27.1), so
        # recovery never takes up an archived or renamed ready run.
        if    !@events.first(&moves-run) { 'ready' }
        elsif %run<final>       { %run<final> }
        elsif %run<paused>      { 'paused' }
        elsif @states.grep('running') { 'running' }
        elsif @states.grep('waiting') { 'waiting' }
        else                    { 'running' }
    };
    %out<waiting> = %index.keys.grep({
        %blocks{$_}<state> eq 'waiting' && %blocks{$_}<wait>
    }).sort.List;
    # Every open wait (api.md §15.1), from every block record, not only the
    # graph's: E33's memo folds without a graph and must agree with E1. A block's
    # state comes from its own events, so the graph changes no wait here.
    %out<waits> = %blocks.keys.sort.grep({
        %blocks{$_}<state> eq 'waiting' && %blocks{$_}<wait>
    }).map(-> $id {
        my $reason = %blocks{$id}<wait><reason> // Any;
        my $tool = ($reason // '') eq 'tool';
        %( block => $id, :$reason,
           tool => $tool ?? %blocks{$id}<wait><tool> // Any !! Any,
           # api.md §25.4: the subagent that asks; null when the main thread does.
           subagent_type => $tool ?? %blocks{$id}<wait><subagent_type> // Any !! Any )
    }).Array;
    %out<todos> = @todos.map(*.Hash).Array;
    %out<todo-ids> = %todo-ids.keys.Set;
    %out<cost> = [+] %blocks.values.map(*<cost>);
    %out<account-in-use> = $in-use // (%out<account> // {})<id> // 'default';
    # api.md §23.4: why a paused run is paused, from its last `run-paused`.
    %out<pause> = Nil;
    if %out<run> eq 'paused' {
        my %p = %run<pause> // {};
        %out<pause> = do given %p<reason> // '' {
            when 'budget' {
                %( reason => 'budget', reached => %p<reached> // Any, budget => %p<budget> // Any,
                   resumes_at => %p<resumes_at> // Any, |(account => $_ with %p<account>) )
            }
            # api.md §32.5: the week ahead of its pace.
            when 'daily-budget' { %( reason => 'daily-budget', reached => %p<reached> // Any, resumes_at => %p<resumes_at> // Any,
                                     |(account => $_ with %p<account>) ) }
            default { %( reason => 'you' ) }
        };
        %out<pause-seq> = %p<seq>;
    }
    # Each worktree: open while the run goes on, or has no end commit since
    # the last event of a block in its project (E16 opens it again); else by
    # its last worktree event.
    for @wt-order -> $k {
        %wts{$k}<state> = %out<run> eq any(<finished stopped>) && %phase{$k}
                          && %committed-at{$k} > (%last-block{$k} // -1)
            ?? %phase{$k} !! 'open';
    }
    %out<worktrees> = @wt-order.sort({ $_ ne '' }).map({ %wts{$_} }).Array;   # home first
    %out<worktree> = %wts{''} // Nil;
    %out<archived> = $marked ?? $mark
        !! nothing-left(%out<run>, %out<worktrees>, %out<status>)
            ?? %( at => later-time(%out<updated>, (%out<status> // {})<at>), by => 'auto' ) !! Nil;
    # A chat holds the working tree only while a turn works or a tool
    # request waits; on "your turn" it holds nothing (api.md §10.3).
    %out<chat-working> = %index.keys.first({
        my $b = %blocks{$_};
        $b<chat> && ($b<state> eq 'running'
                     || ($b<state> eq 'waiting' && ($b<wait><reason> // '') eq 'tool'))
    }) // Nil;
    %out
}

#| Rule 2 of History (api.md §17.1, §19.12, §42.3): every worktree merged
#| or discarded, or, the run finished, committed with no files; a run
#| finished in the main tree. And the run has no status, or its last one.
sub nothing-left(Str $run, @worktrees, $status? --> Bool) {
    return False if $status ~~ Associative && !$status<end>;
    return $run eq 'finished' unless @worktrees;
    !@worktrees.first({ !settled($_, $run) })
}

#| The later of two event times (either may be undefined).
sub later-time($a, $b) {
    return $a without $b;
    return $b without $a;
    DateTime.new($b).Instant > DateTime.new($a).Instant ?? $b !! $a
}

#| The block a next message would resume (api.md §42.6): a chat on "your
#| turn", else the block of the last `block-started` or `block-continued`
#| whose block has a session. `{block, session, project}` (`project` the
#| handle of the block's tree, Nil for home), or Nil: no such block, or an
#| imported run.
sub resume-target(%state, @events --> Hash) is export {
    return Nil if %state<imported>;
    my %blocks = %state<blocks> // {};
    my $id = (%state<waits> // []).first({ (.<reason> // '') eq 'turn' && (%blocks{.<block>} // {})<session> })<block>;
    $id //= @events.reverse.first({
        (.<type> // '') eq 'block-started' | 'block-continued' && .<block>.defined && (%blocks{.<block>} // {})<session>
    })<block>;
    return Nil without $id;
    my $b = %blocks{$id};
    %( block => $id, session => $b<session>, project => $b<project> // Nil, |(account => $_ with $b<account>) )
}

sub settled($w, Str $run --> Bool) {
    my $state = $w<state> // '';
    so $state eq any(<merged discarded>) || ($run eq 'finished' && $state eq 'committed' && !$w<files>)
}

#| "Needs you" (api.md §15.1, §19.12, §23.4): the run is not paused and has
#| an open wait other than a chat's "your turn", or it paused at its budget
#| (`$pause` the fold's `pause`), or any worktree has a result to merge.
#| `$worktrees` is the fold's `worktrees` (or one entry, or Nil). E1's and
#| E33's order use this rule.
sub needs-you(Str $state, @waits, $worktrees, $pause? --> Bool) is export {
    ($state ne 'paused' && @waits.first({ (.<reason> // '') ne 'turn' }).defined)
        || ($state eq 'paused' && $pause ~~ Associative && ($pause<reason> // '') ∈ <budget daily-budget>)
        || has-result($worktrees)
}

#| A result to merge: a worktree whose `state` is committed and whose end
#| commit changes a file. An end commit with no files has nothing to merge
#| (E20 says `applied`, the result panel offers Clean up), so it never nags.
#| Takes one entry or a list of them (any entry counts).
sub has-result($worktrees --> Bool) is export {
    return so $worktrees.first({ has-result($_) }) if $worktrees ~~ Positional;
    so $worktrees && ($worktrees<state> // '') eq 'committed' && $worktrees<files>
}

#| The verdict a test sees: that of the block's last `block-finished`.
#| A block that is skipped has none, even if an earlier loop round left one
#| (syntax.md §3: a test on a skipped block is false).
sub verdict-of(%state, Str $id) is export {
    my $b = %state<blocks>{$id} // return Nil;
    return Nil if $b<state> eq 'skipped';
    $b<finished><verdict>
}

#| A `when` or `until` test. A block with no verdict makes the test false,
#| with or without `not`: an unknown verdict never lets a block run.
sub test-holds(%state, %test --> Bool) is export {
    my $verdict = verdict-of(%state, %test<block>);
    return False without $verdict;
    so ($verdict eq %test<value>) xor %test<not>
}
