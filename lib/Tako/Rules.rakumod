use JSON::Fast;
use Tako::Claude;
use Tako::Framework;
use Tako::Git :on-path;
use Tako::Usage;

#| The rules a run or chat is under (docs/api.md §40, ADR-039; §41,
#| ADR-040): the three switches and where each came from, the musts and
#| the sandbox's allow lists, what they add to Tako's one `--settings`, the
#| rows read from the settings files and agents (frozen in
#| `run-started.rules`), and E66's rows. Starts only E68's short call.
unit module Tako::Rules;

our @SWITCHES is export = <no_coauthor commit_guard sandbox>;
my %DEFAULT = no_coauthor => True, commit_guard => True, sandbox => False;

#| The five templates of a must (api.md §41.1), nothing else.
our @TEMPLATES is export = <no-command ask-command no-write no-read no-host>;

#| Always allowed with the sandbox on (api.md §41.2, runner.md V30).
our @BUILTIN-WRITE is export = '~/.npm', '~/.raku', '~/.cache';
our @BUILTIN-HOSTS is export = 'registry.npmjs.org',;
my constant MAX-ALLOW = 50;
my constant VALUE-CUT = 200;
my constant FROM-CUT = 200;
our constant MAX-MUSTS is export = 50;        # per file: --settings and the hook's argument stay far below Windows' 32K command line

my constant MAX-ROWS = 200;
my constant HOOK-CUT = 300;
my constant R2-TOOLS = 'Edit,Write,NotebookEdit';
my constant MAX-BOUNDARIES = 40;
my constant BOUNDARY-CUT = 200;
#| The sentence for an ask that nobody can answer in a stage (§40.5).
my constant NO-ONE = 'In stages it is refused: no one is there to answer.';

our constant BAD-RULES is export = 'Rules take no_coauthor, commit_guard and sandbox: true, false, or null to remove.';
our constant BAD-TEMPLATE is export = 'template is one of no-command, ask-command, no-write, no-read, no-host.';
our constant BAD-COMMAND is export = 'Command words are the start of a command, like git push: at most 200 characters, one line, no : or *.';
our constant BAD-PATH is export = 'A path is a glob in the project, like prod/** — not /etc or ../x.';
our constant BAD-HOST is export = 'A host is a name like api.stripe.com or *.stripe.com.';
our constant BAD-SHELL is export = 'Use plain command words: quotes and shell characters cannot be matched.';
our constant TOO-MANY-MUSTS is export = "A rules file holds at most {MAX-MUSTS} musts; remove one first.";

# --- The switches (§40.1) -------------------------------------------------------

#| Where a scope's switches live: `mine` ~/.tako/rules.json, `project`
#| `<main folder>/.tako/rules.json` (never a worktree).
sub rules-path(Str $scope, IO::Path :$home!, IO::Path :$main --> IO::Path) is export {
    $scope eq 'mine' ?? $home.add('.tako/rules.json') !! $main.add('.tako/rules.json')
}

#| One rules file: `values` (the switches it sets, as Bool), `musts` (the
#| ones that pass the checks), `allow` (`sandbox_allow`'s `write` and
#| `hosts` that pass, §41.2) and `problem` (Nil, or what is ignored and
#| why). A missing file sets nothing; so does one that is no plain file (a
#| committed link to /dev/zero or a FIFO would hang).
sub read-rules(IO::Path $file --> Hash) is export {
    my %none = values => {}, musts => [], allow => { write => [], hosts => [] }, problem => Nil;
    return %none unless $file.f;
    my $j = try from-json($file.slurp);
    return %( |%none, problem => "{$file.absolute} is not valid JSON; it is ignored." )
        unless $j ~~ Associative;
    my @problems;
    my @musts;
    if $j<musts>:exists {
        if $j<musts> ~~ Positional {
            for $j<musts>.list -> $m {
                with must-problem($m) { @problems.push: "{$file.absolute}: a must is ignored: $_" }
                else { @musts.push: %( id => $m<id>, template => $m<template>, value => $m<value>,
                                       from => ($m<from>.defined && $m<from> ~~ Str ?? $m<from> !! Nil),
                                       |(made => $m<made> if $m<made> ~~ Str) ) }
            }
        }
        else { @problems.push: "{$file.absolute}: musts is not a list; it is ignored." }
    }
    if @musts > MAX-MUSTS {
        @problems.push: "{$file.absolute}: more than {MAX-MUSTS} musts; these are ignored: "
                      ~ @musts[MAX-MUSTS .. *].map(*<id>).join(', ') ~ '.';
        @musts = @musts.head(MAX-MUSTS);
    }
    my %allow = sandbox-allow-of($j, $file, @problems);
    %( values => %( @SWITCHES.grep({ $j{$_} ~~ Bool }).map({ $_ => $j{$_} }) ), :@musts, :%allow,
       problem => (@problems ?? @problems.join(' ') !! Nil) )
}

#| `sandbox_allow` of a parsed rules file (§41.2): each of `write` and
#| `hosts` that passes the checks; one that fails is ignored and named in
#| `problems`; more than 50 entries ignore the whole key.
sub sandbox-allow-of($j, IO::Path $file, @problems --> Hash) {
    my %out = write => [], hosts => [];
    return %out unless $j<sandbox_allow>:exists;
    my $a = $j<sandbox_allow>;
    my $name = "{$file.absolute}: sandbox_allow";
    unless $a ~~ Associative {
        @problems.push: "$name is not an object; it is ignored.";
        return %out;
    }
    my @keys = <write hosts>.grep({ $a{$_}:exists });
    my $count = [+] @keys.map({ $a{$_} ~~ Positional ?? $a{$_}.elems !! 1 });
    if $count > MAX-ALLOW {
        @problems.push: "$name has $count entries, more than {MAX-ALLOW}; it is ignored.";
        return %out;
    }
    for @keys -> $k {
        my $list = $a{$k};
        unless $list ~~ Positional {
            @problems.push: "$name.$k is not a list; it is ignored.";
            next;
        }
        with $list.first({ $k eq 'write' ?? !allow-write-ok($_) !! !host-ok($_) }, :p) {
            my $what = $k eq 'write' ?? 'a folder under ~/ or an absolute path, never / or ~ alone' !! 'a host name';
            @problems.push: "$name.$k: {to-json(.value, :!pretty)} is not $what; the list is ignored.";
            next;
        }
        %out{$k} = $list.unique.Array;
    }
    %out
}

#| A folder under `~/` or an absolute path: never `/` or `~` alone, also not
#| spelled `/.`, `~/..` or `~/*`; one line.
sub allow-write-ok($e --> Bool) {
    return False unless $e ~~ Str && $e !~~ / <:Cc> | <[*?[]> /;
    my $rest = $e.starts-with('~/') ?? $e.substr(2) !! $e.starts-with('/') ?? $e.substr(1) !! return False;
    my @parts = $rest.split('/').grep(*.trim.chars);
    so @parts && @parts.none eq any <. ..>
}

sub host-ok($e --> Bool) {
    $e ~~ Str && $e.chars <= 253 && so $e ~~ / ^ [ '*.' ]? <[A..Za..z0..9-]>+ [ '.' <[A..Za..z0..9-]>+ ]* $ /
}

# --- Musts (§41.1, §41.2) -------------------------------------------------------------

#| The kind of value a template takes: `command`, `path` or `host`.
sub value-kind(Str $template --> Str) {
    $template eq 'no-command' | 'ask-command' ?? 'command' !! $template eq 'no-host' ?? 'host' !! 'path'
}

#| Why VALUE does not fit TEMPLATE (a 400's message), or Nil (§41.1):
#| command words (at most 200 characters, one line, no `:` or `*`, no
#| quotes or shell characters: `" ' ; | & ( ) $` backtick backslash); a glob
#| relative to the tree (no `..`, no leading `/` or `~`, no `//`); a host.
sub must-value-problem($template, $value --> Str) is export {
    return BAD-TEMPLATE unless $template ~~ Str && $template ∈ @TEMPLATES;
    given value-kind($template) {
        when 'command' {
            return BAD-COMMAND unless $value ~~ Str && $value.trim.chars && $value.chars <= VALUE-CUT
                                      && $value !~~ / <[\n\r:*]> /;
            # The hook compares plain words: `git "push"` would read Enforced and match nothing.
            return BAD-SHELL if $value ~~ / <["';|&()$`\\]> /;
        }
        when 'path' {
            return BAD-PATH unless $value ~~ Str && $value.trim.chars && $value.chars <= VALUE-CUT;
            my $v = $value.trim;
            return BAD-PATH if $v ~~ / <[\n\r\\]> / || $v.contains('..') || $v.starts-with('/' | '~') || $v.contains('//')
                               || $v ~~ / ^ <[A..Za..z]> ':' /;      # C:/x is absolute on Windows
        }
        when 'host' { return BAD-HOST unless host-ok($value ~~ Str ?? $value.trim !! $value) }
    }
    Nil
}

#| A value as Tako stores it: command words with single spaces, a path
#| trimmed, a host trimmed and in lower case.
sub normal-value(Str $template, Str $value --> Str) is export {
    given value-kind($template) {
        when 'command' { $value.words.join(' ') }
        when 'host'    { $value.trim.lc }
        default        { $value.trim }
    }
}

#| Why a must read from a file (or a frozen log) is not used, or Nil.
sub must-problem($m --> Str) is export {
    return 'it is not an object' unless $m ~~ Associative;
    return 'its id is not m- and 4 hex characters' unless $m<id> ~~ Str && $m<id> ~~ / ^ 'm-' <xdigit> ** 4 $ /;
    return "{$m<id>}: $_" with must-value-problem($m<template>, $m<value>);
    return "{$m<id>}: its value is not as Tako writes it"
        unless $m<value> eq normal-value($m<template>, $m<value>);
    return "{$m<id>}: from is not text" if $m<from>.defined && $m<from> !~~ Str;
    Nil
}

#| The line a must is made from: trimmed, cut to 200 characters, or Nil.
sub must-from($from --> Str) is export {
    return Str unless $from ~~ Str && $from.trim.chars;
    my $f = $from.trim;
    $f.chars > FROM-CUT ?? $f.substr(0, FROM-CUT) !! $f
}

#| What one must compiles to (§41.1): its `permissions` rules, its words
#| for the `must` hook, and a host must's `deniedDomains` entry.
sub compile-must(%m --> Hash) {
    my $v = %m<value>;
    given %m<template> {
        when 'no-command'  { %( deny => ["Bash($v:*)"], hook => { deny => [$v] } ) }
        when 'ask-command' { %( ask => ["Bash($v:*)"], hook => { ask => [$v] } ) }
        # No sandbox path list: a relative denyWrite in --settings blocks nothing, the
        # Edit/Read deny reaches the sandbox itself (runner.md V31, api.md §41.1).
        when 'no-write'    { %( deny => ["Edit($v)"] ) }
        when 'no-read'     { %( deny => ["Read($v)"] ) }
        when 'no-host'     { %( deny => ["WebFetch(domain:$v)"], hook => { hosts => [$v] }, sandbox => { deniedDomains => [$v] } ) }
    }
}

my %SANDBOX-KEY = deniedDomains => 'sandbox.network.deniedDomains';

#| The exact rules of one must, as E69's `rules` and the frozen record
#| list them: permissions, the hook's answer, and the sandbox lines when
#| the sandbox is on.
sub must-rule-lines(%m, Bool :$sandbox --> List) is export {
    my %c = compile-must(%m);
    my @out;
    @out.push: "permissions.deny: $_" for (%c<deny> // []).list;
    @out.push: "permissions.ask: $_" for (%c<ask> // []).list;
    with %c<hook> -> %h {
        @out.push: "tako-hook must: deny $_" for (%h<deny> // []).list;
        @out.push: "tako-hook must: ask $_" for (%h<ask> // []).list;
        @out.push: "tako-hook must: deny commands that name $_" for (%h<hosts> // []).list;
    }
    if $sandbox {
        for (%c<sandbox> // {}).sort(*.key) -> (:key($k), :value(@v)) { @out.push: "%SANDBOX-KEY{$k}: $_" for @v }
    }
    @out.List
}

my %CORE = 'no-command' => 'Claude cannot run `%s`', 'ask-command' => 'Claude asks you before running `%s`',
           'no-write' => 'Claude cannot change files in `%s`', 'no-read' => 'Claude cannot read files in `%s`',
           'no-host' => 'Claude cannot reach `%s`';

my %STAGES = 'no-command' => 'Stages cannot run %s. A stage whose work needs it will fail its task without saying so.',
             'ask-command' => 'Stages never run %s: nobody can answer there. A stage whose work needs it will fail its task without saying so.',
             'no-write' => 'Stages cannot write in %s. A stage whose work is there will fail its task without saying so.',
             'no-read' => 'Stages cannot read %s. A stage whose work needs it will fail its task without saying so.',
             'no-host' => 'Stages cannot reach %s. A stage whose work needs it will fail its task without saying so.';

#| 41.1's label limit in plain words (§41.7): the caveat of an E66 must
#| row. Path and host musts have none with the sandbox on.
sub must-caveat(Str $template, Bool :$sandbox --> Str) is export {
    given $template {
        when 'no-command'  { 'A script that runs it is not caught' }
        when 'ask-command' { "{NO-ONE} A script that runs it is not caught" }
        when 'no-write'    { $sandbox ?? Str !! "Blocks Claude's edits and shell writes. A program Claude starts (python3, a script) can still write there" }
        when 'no-read'     { $sandbox ?? Str !! "Blocks Claude's reads and shell reads. A program Claude starts can still read there" }
        when 'no-host'     { $sandbox ?? Str !! 'Blocks web fetches and commands that name the host. A program Claude starts can still connect' }
    }
}


#| E69's sentences, made by the server only (§41.5): `words`, `rules`,
#| `stages`, `limit`. `sandbox`: whether it is on where the must applies;
#| `project`: the project's name for the limit's advice, if any.
sub must-preview(%m, Bool :$sandbox, :$project --> Hash) is export {
    my $v = %m<value>;
    my $core = sprintf(%CORE{%m<template>}, $v);
    my $turn-on = "Turn on the sandbox{$project ?? " for $project" !! ''} to close that.";
    my $limit = do given %m<template> {
        when 'no-command' | 'ask-command' { "The hook sees the command, not what a script runs: a script (sh ./x.sh) can still run $v." }
        when 'no-write' { $sandbox ?? Str !! "Without the sandbox, a program (python3, a script) can still write here. $turn-on" }
        when 'no-read'  { $sandbox ?? Str !! "Without the sandbox, a program (python3, a script) can still read here. $turn-on" }
        when 'no-host'  { $sandbox ?? Str !! "Without the sandbox, a program (python3, a script) can still connect to $v. $turn-on" }
    };
    %( words => "$core, in chats and stages, from the next run or chat.",
       rules => must-rule-lines(%m, :$sandbox).Array,
       stages => sprintf(%STAGES{%m<template>}, $v), :$limit )
}

#| The text of an E66 must row: the first part of its `words`.
sub must-text(%m --> Str) { sprintf(%CORE{%m<template>}, %m<value>) }

#| The id of the must with TEMPLATE and VALUE in FILE, or Nil.
sub find-must(IO::Path $file, Str $template, Str $value) is export {
    (read-rules($file)<musts>.first({ .<template> eq $template && .<value> eq $value }) // {})<id>
}

#| E69's write: the must appended to FILE's `musts` with a new id (unique
#| in the file) and `made`; the file's other keys kept. Returns the id. The
#| caller holds the server lock.
sub add-must(IO::Path $file, %m --> Str) is export {
    my @raw = raw-musts($file);
    my %ids = @raw.grep(Associative).map({ (.<id> // '') => True });
    my $id;
    repeat { $id = 'm-' ~ (^65536).pick.fmt('%04x') } while %ids{$id};
    @raw.push: %( :$id, template => %m<template>, value => %m<value>, from => %m<from>,
                  made => DateTime.now.truncated-to('second').Str );
    write-rules($file, { musts => @raw });
    $id
}

#| E70's write: the must ID taken out of FILE's `musts`. False when the
#| file has no such id. The caller holds the server lock.
sub remove-must(IO::Path $file, Str $id --> Bool) is export {
    my @raw = raw-musts($file);
    my @kept = @raw.grep({ !($_ ~~ Associative && ($_<id> // '') eq $id) });
    return False if @kept.elems == @raw.elems;
    write-rules($file, { musts => @kept });
    True
}

#| A rules file's `musts` as written, checked or not.
sub raw-musts(IO::Path $file --> Array) {
    my $j = $file.f ?? (try from-json($file.slurp)) !! Nil;
    $j ~~ Associative && $j<musts> ~~ Positional ?? $j<musts>.Array !! []
}

#| The rules as they resolve now (§40.1, §41.2): `switches` (name ->
#| {on, from}: the project's file, then the personal one, then the
#| default: on, `sandbox` off); `musts` of both files, each with its
#| `scope`, the same template and value once (the project's); `allow`, the
#| sandbox's lists, built-in first, then both files' `sandbox_allow`; and
#| `problem` (what is ignored, or Nil). Without `main`: personal and default.
sub resolve-switches(IO::Path :$main, IO::Path :$home! --> Hash) is export {
    my %mine = read-rules(rules-path('mine', :$home));
    my %proj = $main.defined ?? read-rules(rules-path('project', :$home, :$main))
                             !! %( values => {}, musts => [], allow => { write => [], hosts => [] }, problem => Nil );
    my %switches = @SWITCHES.map(-> $k {
        $k => (%proj<values>{$k}:exists) ?? %( on => %proj<values>{$k}, from => 'project' )
           !! (%mine<values>{$k}:exists) ?? %( on => %mine<values>{$k}, from => 'mine' )
           !! %( on => %DEFAULT{$k}, from => 'default' )
    });
    my (%seen, @musts);
    for |%proj<musts>.map({ %( |$_, scope => 'project' ) }), |%mine<musts>.map({ %( |$_, scope => 'mine' ) }) -> %m {
        @musts.push: %m unless %seen{"%m<template>\0%m<value>"}++;
    }
    my %allow = write => (|@BUILTIN-WRITE, |%proj<allow><write>, |%mine<allow><write>).unique.Array,
                hosts => (|@BUILTIN-HOSTS, |%proj<allow><hosts>, |%mine<allow><hosts>).unique.Array;
    my @problems = (%proj<problem>, %mine<problem>).grep(*.defined);
    %( :%switches, :@musts, :%allow, problem => (@problems ?? @problems.join(' ') !! Nil) )
}

#| Why E67's body cannot be written, or Nil: only `scope`, `project` and
#| the switches, each true, false or null, and at least one switch.
sub rules-body-problem(%body --> Str) is export {
    return BAD-RULES if %body.keys.grep({ $_ ∉ (|@SWITCHES, 'scope', 'project') });
    return BAD-RULES unless %body.keys.grep(* ∈ @SWITCHES);
    return BAD-RULES if @SWITCHES.grep({ (%body{$_}:exists) && %body{$_}.defined && %body{$_} !~~ Bool });
    Nil
}

#| Why FILE must not be written (E67, E69, E70 answer 409), or Nil: it is
#| a plain file but not a JSON object. Tako never overwrites what it cannot
#| read. Something that is no plain file (a FIFO) is replaced, never read.
sub rules-file-broken(IO::Path $file --> Str) is export {
    return Nil unless $file.f;
    (try from-json($file.slurp)) ~~ Associative ?? Nil !! "{$file.absolute} is not valid JSON; fix or delete it first."
}

#| E67's write: each switch of `changes` set, or removed when undefined
#| (JSON null); the file's other keys kept. A temporary file, then rename.
#| A file that does not parse is never replaced: it dies (rules-file-broken
#| says why first). The caller holds the server lock.
sub write-rules(IO::Path $file, %changes --> Nil) is export {
    with rules-file-broken($file) { die $_ }
    my $old = $file.f ?? (try from-json($file.slurp)) !! Nil;
    my %j = $old ~~ Associative ?? $old.Hash !! {};
    for %changes.kv -> $k, $v {
        if $v.defined { %j{$k} = $v } else { %j{$k}:delete }
    }
    $file.parent.mkdir;
    my $tmp = $file.parent.add(".{$file.basename}.{$*PID}-{(^1_000_000).pick}.tmp");
    $tmp.spurt(to-json(%j, :sorted-keys) ~ "\n");
    $tmp.rename($file);
    CATCH { default { try $tmp.unlink if $tmp && $tmp.e; .rethrow } }
}

# --- Tako's --settings (§40.1 to §40.3) --------------------------------------------

#| The one script both hooks run (resources/hooks/tako-hook): installed, or
#| in the source tree (with -Ilib there is no %?RESOURCES).
sub hook-path(--> IO::Path) is export {
    my $installed = (try %?RESOURCES<hooks/tako-hook>.IO);
    $installed && $installed.e ?? $installed
        !! $?FILE.IO.parent.parent.parent.add('resources/hooks/tako-hook')
}

sub sh-quote(Str $s --> Str) { "'" ~ $s.subst("'", "'\\''", :g) ~ "'" }

#| A hook's command line: perl and the script, so neither its file mode
#| nor a missing shebang (an installed resource, Windows) switches it off.
sub hook-command(IO::Path $hook, *@args --> Str) is export {
    ('perl', sh-quote($hook.absolute.subst('\\', '/', :g)),
     |@args.map({ $_ ~~ /^ <[\w\-+/=]>+ $/ ?? $_ !! sh-quote($_) })).join(' ')
}

#| The keys a run's frozen `rules` add to every Claude process's
#| `--settings`: always the `InstructionsLoaded` hook writing to
#| `instructions` and `disableAllHooks: false`; `attribution` when
#| `no_coauthor` is on; the commit guard when `commit_guard` is on; the
#| musts and the sandbox (must-settings). A run without `rules` (before
#| §40, imported) gets nothing.
sub rule-settings($rules, IO::Path :$instructions!, IO::Path :$hook = hook-path() --> Hash) is export {
    return {} unless $rules ~~ Associative;
    my %hooks = InstructionsLoaded => [%( hooks => [%( type => 'command',
        command => hook-command($hook, 'instructions', $instructions.absolute) ),] ),];
    %hooks<PreToolUse> = [%( matcher => 'Bash', hooks => [%( type => 'command',
        command => hook-command($hook, 'commit-guard') ),] ),] if switch-on($rules, 'commit_guard');
    merge-settings(%( disableAllHooks => False, :%hooks, |attribution-settings($rules) ), must-settings($rules, :$hook))
}

#| What a frozen `rules`' musts and sandbox add (§41.1 to §41.3): the
#| `permissions` rules; a second PreToolUse entry on Bash, `tako-hook must
#| <base64>`, when there is a command or host must; with `sandbox` on, the
#| sandbox block: it fails rather than run unsandboxed, never
#| `excludedCommands`, never a removed prompt, the host musts'
#| `deniedDomains` and the frozen allow lists. A must that fails the
#| checks (a log edited by hand) is left out.
sub must-settings($rules, IO::Path :$hook = hook-path() --> Hash) is export {
    return {} unless $rules ~~ Associative;
    my @musts = $rules<musts> ~~ Positional ?? $rules<musts>.grep({ !must-problem($_) }) !! ();
    my (@deny, @ask, %hook, %sb);
    for @musts -> %m {
        my %c = compile-must(%m);
        @deny.append: (%c<deny> // []).list;
        @ask.append: (%c<ask> // []).list;
        %hook{.key}.append: .value.list for (%c<hook> // {}).pairs;
        %sb{.key}.append: .value.list for (%c<sandbox> // {}).pairs;
    }
    my %s;
    %s<permissions><deny> = @deny.unique.Array if @deny;
    %s<permissions><ask> = @ask.unique.Array if @ask;
    if %hook {
        my $arg = base64(to-json(%( <deny ask hosts>.map({ $_ => (%hook{$_} // []).unique.Array }) ),
                                 :!pretty, :sorted-keys).encode('utf8'));
        %s<hooks><PreToolUse> = [%( matcher => 'Bash', hooks => [%( type => 'command',
            command => hook-command($hook, 'must', $arg) ),] ),];
    }
    if switch-on($rules, 'sandbox') {
        my $allow = $rules<sandbox><allow>;
        my @write = $allow ~~ Associative && $allow<write> ~~ Positional ?? $allow<write>.list !! @BUILTIN-WRITE;
        my @hosts = $allow ~~ Associative && $allow<hosts> ~~ Positional ?? $allow<hosts>.list !! @BUILTIN-HOSTS;
        my sub list($k) { %sb{$k} ?? ($k => %sb{$k}.unique.Array) !! Empty }
        %s<sandbox> = %( enabled => True, failIfUnavailable => True, allowUnsandboxedCommands => False,
                         autoAllowBashIfSandboxed => False, filesystem => %( allowWrite => @write.Array ),
                         network => %( list('deniedDomains'), allowedDomains => @hosts.Array ) );
    }
    %s
}

#| Base64 of BYTES (the `must` hook's argument: no file, no shell quoting).
sub base64(Blob $bytes --> Str) is export {
    my @c = |('A' .. 'Z'), |('a' .. 'z'), |('0' .. '9'), '+', '/';
    $bytes.list.rotor(3, :partial).map(-> @t {
        my $n = (@t[0] +< 16) +| ((@t[1] // 0) +< 8) +| (@t[2] // 0);
        @c[($n +> 18) +& 63] ~ @c[($n +> 12) +& 63]
            ~ (@t > 1 ?? @c[($n +> 6) +& 63] !! '=') ~ (@t > 2 ?? @c[$n +& 63] !! '=')
    }).join
}

#| `attribution` (commit and PR line empty) when `no_coauthor` is on in
#| `switches` (a frozen `rules` or resolve-switches' `switches`), else {}.
sub attribution-settings($switches --> Hash) is export {
    switch-on($switches, 'no_coauthor') ?? %( attribution => { commit => '', pr => '' } ) !! {}
}

sub switch-on($switches, Str $k --> Bool) {
    so $switches ~~ Associative && $switches{$k} ~~ Associative && $switches{$k}<on>
}

# --- The frozen record (§40.4) -----------------------------------------------------

#| The managed settings file Claude Code reads on this system, if any.
sub managed-settings(--> IO::Path) is export {
    my $p = $*DISTRO.is-win ?? 'C:/Program Files/ClaudeCode/managed-settings.json'
         !! $*DISTRO.name ~~ /:i macos|darwin/ ?? '/Library/Application Support/ClaudeCode/managed-settings.json'
         !! '/etc/claude-code/managed-settings.json';
    $p.IO
}

#| The settings files of Claude Code's `project,local` sources for a run
#| in `main` (a worktree copies the main folder's): source -> path.
sub settings-files(IO::Path :$main!, :$managed --> List) {
    (('.claude/settings.json' => $main.add('.claude/settings.json')),
     ('.claude/settings.local.json' => $main.add('.claude/settings.local.json')),
     |(($managed.absolute => $managed) if $managed.defined)).List
}

sub file-hash(IO::Path $f) { $f.f ?? 'sha256:' ~ sha256-hex($f.slurp(:bin)) !! Nil }

#| How a file is named in a row: relative inside `main`, else absolute.
sub source-of(IO::Path $f, IO::Path $main --> Str) {
    my $abs = $f.absolute.subst('\\', '/', :g);
    my $root = $main.absolute.subst('\\', '/', :g).subst(/ '/' $ /, '') ~ '/';
    $abs.starts-with($root) ?? $abs.substr($root.chars) !! $abs
}

#| The file a row's `source` names (the inverse of source-of).
sub source-file(Str $source, IO::Path $main --> IO::Path) {
    $source.IO.is-absolute ?? $source.IO !! $main.add($source)
}

#| The rows of one settings file: permissions (deny, ask, allow), hooks
#| (event, matcher, command cut to 300 characters), and a `setting` row
#| for each key Tako's `--settings` overrides.
sub settings-rows($j, Str $source, %switches --> List) {
    return () unless $j ~~ Associative;
    my @rows;
    if $j<permissions> ~~ Associative {
        for <deny ask allow> -> $effect {
            my $list = $j<permissions>{$effect};
            next unless $list ~~ Positional;
            @rows.push: %( force => 'enforced', kind => 'permission', :$effect, text => $_, where => Nil, :$source )
                for $list.grep(Str);
        }
    }
    if $j<hooks> ~~ Associative {
        for $j<hooks>.keys.sort -> $event {
            my $groups = $j<hooks>{$event};
            next unless $groups ~~ Positional;
            for $groups.grep(Associative) -> $g {
                my $on = $event ~ ($g<matcher> ~~ Str && $g<matcher>.chars ?? " $g<matcher>" !! '');
                for ($g<hooks> // []).grep(Associative) -> $h {
                    my $what = $h<command> ~~ Str ?? $h<command> !! ($h<type> // 'hook');
                    my $text = "$on: $what";
                    $text = $text.substr(0, HOOK-CUT) if $text.chars > HOOK-CUT;
                    @rows.push: %( force => 'enforced', kind => 'hook', :$text, where => Nil, :$source );
                }
            }
        }
    }
    if switch-on(%switches, 'no_coauthor') && $j<attribution> ~~ Associative {
        for <commit pr> -> $k {
            next unless $j<attribution>{$k}:exists;
            @rows.push: %( force => 'enforced', kind => 'setting', where => Nil, :$source, overridden_by => 'Tako',
                           text => "attribution.$k: {to-json($j<attribution>{$k}, :!pretty)}" );
        }
    }
    @rows.push: %( force => 'enforced', kind => 'setting', text => 'disableAllHooks: true', where => Nil, :$source,
                   overridden_by => 'Tako' ) if ($j<disableAllHooks> // False) === True;
    @rows.List
}

#| The rows of the agents a run's stages run as. `performers`: per stage
#| `{id, agent, repo, read-only}` (repo: the main folder its agent file is
#| looked up in). An agent's `tools:` line and R2's `--disallowedTools`
#| are enforced; its prompt is advice. `files` gets each agent file's hash.
sub agent-rows(@performers, IO::Path :$main!, IO::Path :$home!, :%files --> List) {
    my (%by-file, @order, @read-only);
    for @performers -> %p {
        @read-only.push: %p<id> if %p<read-only>;
        next if %p<agent>.starts-with('/');
        my $file = agent-path(%p<agent>, repo => %p<repo>, :$home);
        if $file ~~ Failure { $file.handled = True; next }
        my $key = $file.absolute;
        @order.push: $key unless %by-file{$key}:exists;
        %by-file{$key}<agent> = %p<agent>;
        %by-file{$key}<file> = $file;
        %by-file{$key}<where>.push: %p<id>;
    }
    my @rows;
    for @order -> $key {
        my %a = %by-file{$key};
        my $source = source-of(%a<file>, $main);
        %files{$source} = $_ with file-hash(%a<file>);
        my %agent = agent-file((try %a<file>.slurp) // '');
        with %agent<tools> -> @tools {
            @rows.push: %( force => 'enforced', kind => 'tools', text => "Only {@tools.join(', ')}",
                           where => %a<where>.Array, :$source );
        }
        @rows.push: %( force => 'advice', kind => 'agent', text => "Agent %a<agent>", where => %a<where>.Array, :$source );
    }
    @rows.unshift: %( force => 'enforced', kind => 'tools', text => "No {R2-TOOLS.split(',').join(', ')}: inside parallel",
                      where => @read-only.Array, source => 'Tako' ) if @read-only;
    @rows.List
}

#| The configured rows of a main folder and its settings files' hashes:
#| `{read, files}`. `switches` decide which project settings Tako overrides.
sub configured-rows(IO::Path :$main!, IO::Path :$home!, :%switches!, :@performers, :$managed = managed-settings() --> Hash) is export {
    my (@read, %files);
    for settings-files(:$main, :$managed) -> (:key($source), :value($f)) {
        next unless $f.f;
        %files{$source} = file-hash($f);
        @read.append: settings-rows((try from-json($f.slurp)), $source, %switches);
    }
    @read.append: agent-rows(@performers, :$main, :$home, :%files);
    %( :@read, :%files )
}

#| `run-started.rules` (api.md §40.4, §41.2): the switches as they resolve
#| now (`sandbox` with its resolved `allow` lists when on), the musts with
#| their scope and compiled rules, the configured rows (at most 200, then
#| `cut`), the files' hashes, and `perl: false` when the hook's perl is not
#| on PATH (it cannot run).
sub freeze-rules(IO::Path :$main!, IO::Path :$home!, :@performers, :$managed = managed-settings(),
                 Bool :$perl = perl-found() --> Hash) is export {
    my %live = resolve-switches(:$main, :$home);
    my %switches = %live<switches>;
    my $sandbox = so %switches<sandbox><on>;
    %switches<sandbox> = %( |%switches<sandbox>, allow => %live<allow> ) if $sandbox;
    my @musts = %live<musts>.map({ %( |$_, rules => must-rule-lines($_, :$sandbox).Array ) });
    my %c = configured-rows(:$main, :$home, :%switches, :@performers, :$managed);
    my @read = %c<read>.list;
    my $cut = @read.elems > MAX-ROWS;
    %( |%switches, :@musts, files => %c<files>, read => @read.head(MAX-ROWS).Array, :$cut, |(perl => False unless $perl) )
}

#| Whether perl, which runs Tako's hook, is on PATH now.
sub perl-found(--> Bool) is export { so on-path('perl') }

# --- E66 (§40.5) --------------------------------------------------------------------

# Each group (enforced, advice) starts with its switch rows.
# Musts come right after the commit guard (§41.7), then the sandbox switch.
my %ORDER = 'switch:commit_guard' => 0, 'switch:no_coauthor' => 0, must => 1, 'switch:sandbox' => 2, mode => 3,
            'permission:deny' => 4, 'permission:ask' => 5, 'permission:allow' => 6, hook => 7, setting => 9,
            tools => 10, instructions => 11, agent => 12, boundary => 13, framework => 14;

# Enforced, then advice, then what is off (§40.5 `force`).
my %FORCE-RANK = enforced => 0, advice => 1, off => 2;

sub order-of(%r --> Int) {
    %ORDER{"%r<kind>:{%r<name> // %r<effect> // ''}"} // %ORDER{%r<kind>} // 99
}

#| Whether an allow rule lets a commit through without the guard. Reads
#| the technical text (a frozen `read` row), never the plain words.
sub allows-git(%r --> Bool) {
    %r<kind> eq 'permission' && (%r<effect> // '') eq 'allow'
        && so %r<text> ~~ /^ 'Bash' [ $ | '(' \s* [ '*' | 'git' [ <[\s:*]> | ')' ] ] ] /
}

#| The switch rows of E66 (§40.5, §41.7). `allow`: the first rule that
#| lets git through. `perl`: whether the guard's perl was found (frozen at
#| start); without it the guard cannot run. `context`: `chat` (every stage
#| is a chat), `pipeline` (none is), else both (a mix, or no run). A
#| switch that is off, or cannot run, is `force: "off"`: never enforced,
#| shown under "Not in force".
sub switch-rows(%switches, :$allow, Bool :$perl = True, :@sandbox-allow, :$context --> List) {
    my sub source(%s) {
        given %s<from> {
            when 'project' { '.tako/rules.json' }
            when 'mine'    { '~/.tako/rules.json' }
            default        { 'Tako' }
        }
    }
    my %g = %switches<commit_guard> // { on => False, from => 'default' };
    my %n = %switches<no_coauthor> // { on => False, from => 'default' };
    my $runs = %g<on> && $perl;
    my $no-perl = %g<on> && !$perl;
    my %guard = $runs
        ?? %( force => 'enforced',
              text => ($context // '') eq 'pipeline' ?? 'Stages cannot commit or merge' !! 'Each commit or merge waits for your OK',
              caveat => ($context // '') ?? 'A script that commits is not caught' !! "{NO-ONE} A script that commits is not caught",
              detail => "Tako's hook on git commit, merge, pull, cherry-pick, revert, rebase, am" )
        !! %( force => 'off',
              text => $allow ?? 'Claude commits without asking' !! 'Commits get no extra check from Tako',
              caveat => join(' ', ("perl was not found, so Tako's check cannot run." if $no-perl),
                                  $allow ?? "`$allow<source>` allows git."
                                  !! ($context // '') eq 'pipeline' ?? 'In stages they are refused unless a rule allows git.'
                                  !! 'They still wait for your OK, as any command does, unless a project rule allows git.')
                          .subst(/ '.' $ /, ''),
              detail => ($no-perl ?? 'commit_guard on; perl missing' !! 'commit_guard off')
                        ~ ($allow ?? "; allow $allow<text>" !! '') );
    (%( kind => 'switch', name => 'commit_guard', |%guard, where => Nil, source => source(%g), changed => Nil ),
     %( force => %n<on> ?? 'advice' !! 'off', kind => 'switch', name => 'no_coauthor',
        text => %n<on> ?? 'Claude is no longer told to add itself as co-author' !! 'Claude adds itself as co-author to commits',
        caveat => %n<on> ?? 'Nothing blocks the line: Claude could still write it' !! Nil,
        detail => %n<on> ?? 'attribution: {"commit": "", "pr": ""}' !! "Claude Code's default",
        where => Nil, source => source(%n), changed => Nil ),
     sandbox-row(%switches<sandbox> // { on => False, from => 'default' }, source(%switches<sandbox> // {}),
                 @sandbox-allow)).List
}

#| The caveat of the sandbox row when on (§41.7), also E66's
#| `switches.sandbox.caveat_on`. `allow`: the resolved allow lists, as a
#| map `{write, hosts}` or a flat list; the entries beyond the built-in
#| ones are named.
sub sandbox-caveat($allow --> Str) is export {
    my @all = $allow ~~ Associative ?? (|($allow<write> // []), |($allow<hosts> // [])) !! ($allow // ()).list;
    my @extra = @all.grep({ $_ ∉ (|@BUILTIN-WRITE, |@BUILTIN-HOSTS) });
    'In stages they are refused: no one is there to answer. '
        ~ (@extra ?? "Also allowed: {@extra.join(', ')}"
                  !! 'To allow a folder or site, add it to sandbox_allow in .tako/rules.json')
}

#| E66's sandbox switch row (§41.7). `allow`: the resolved allow lists.
sub sandbox-row(%s, Str $source, @allow --> Hash) {
    %( force => %s<on> ?? 'enforced' !! 'off', kind => 'switch', name => 'sandbox',
       text => %s<on> ?? 'Commands need your OK to write outside the project or reach unlisted sites'
                      !! 'Commands Claude runs can write anywhere and reach any site',
       caveat => %s<on> ?? sandbox-caveat(@allow) !! Nil,
       detail => %s<on> ?? "Sandbox on; always allowed: {(|@BUILTIN-WRITE, |@BUILTIN-HOSTS).join(', ')}" !! 'Sandbox off',
       where => Nil, :$source, changed => Nil )
}

#| E66's must rows (§41.7): enforced, with 41.1's label limit as caveat.
#| A command or host must works through the hook: without perl it is
#| advice and says why.
sub must-rows(@musts, Bool :$sandbox, Bool :$perl = True --> List) {
    @musts.map(-> %m {
        my $hooked = %m<template> ∈ <no-command ask-command no-host>;
        my $runs = $perl || !$hooked;
        %( force => $runs ?? 'enforced' !! 'advice', kind => 'must', id => %m<id>, template => %m<template>,
           scope => %m<scope>, text => must-text(%m),
           caveat => $runs ?? must-caveat(%m<template>, :$sandbox) !! "perl was not found, so Tako's check cannot run",
           detail => must-rule-lines(%m, :$sandbox).join('; '),
           from => %m<from>, where => Nil,
           source => (%m<scope> // '') eq 'mine' ?? '~/.tako/rules.json' !! '.tako/rules.json', changed => Nil )
    }).List
}

# --- Plain words (§40.5 "Plain words", §41.7) ------------------------------------------

my %TOOL-WORDS = Read => 'read files', Grep => 'search', Glob => 'find files', Edit => 'edit files',
                 MultiEdit => 'edit files', Write => 'create files', Bash => 'run commands',
                 WebFetch => 'fetch web pages', WebSearch => 'search the web', NotebookEdit => 'edit notebooks',
                 Task => 'start helper agents', Agent => 'start helper agents';
my %GERUND = run => 'running', edit => 'editing', read => 'reading', fetch => 'fetching',
             search => 'searching', use => 'using';

#| "a, b and c".
sub and-list(@w --> Str) { @w > 1 ?? "{@w.head(*-1).join(', ')} and {@w.tail}" !! @w.join }

#| What a permission rule lets Claude do: `<do>` of the §40.5 table.
sub rule-do(Str $rule --> Str) {
    given $rule {
        when /^ 'Bash' [ '(' \s* '*' \s* ')' ]? $/        { 'run any command' }
        when /^ 'Bash(' (.+?) [ ':*' | ' *' ] ')' $/       { "run `$0 …`" }
        when /^ 'Bash(' (.+) ')' $/                        { "run `$0`" }
        when /^ [ 'Edit' | 'Write' | 'MultiEdit' ] '(' (.+) ')' $/ { "edit `$0`" }
        when /^ [ 'Edit' | 'Write' | 'MultiEdit' ] $/      { 'edit any file' }
        when /^ 'Read(' (.+) ')' $/                        { "read `$0`" }
        when 'Read'                                        { 'read any file' }
        when /^ 'WebFetch(domain:' (.+) ')' $/             { "fetch pages from `$0`" }
        when 'WebFetch'                                    { 'fetch web pages' }
        when 'WebSearch'                                   { 'search the web' }
        when /^ 'mcp__' / {
            my @p = .split('__');
            @p > 2 ?? "use `{@p[2..*].join('__')}` (MCP server `@p[1]`)" !! "use the tools of MCP server `@p[1]`"
        }
        when /^ (<-[(]>+) '(' (.*) ')' $/                  { "use `$0` for `$1`" }
        default                                            { "use `$_`" }
    }
}

#| A hook's matcher as `(acts, it)`: what Claude does and the noun for it.
sub hook-acts($matcher --> List) {
    given $matcher // '' {
        when 'Bash'                        { ('runs a command', 'the command') }
        when 'Edit' | 'Write' | 'MultiEdit' { ('edits a file', 'the edit') }
        when 'Read'                        { ('reads a file', 'the read') }
        when 'WebFetch'                    { ('fetches a page', 'the fetch') }
        when '' | '*'                      { ('uses any tool', 'the tool call') }
        default                            { ("uses `$_`", 'the tool call') }
    }
}

#| `text`, `caveat` and `detail` of a row from its technical form (§40.5):
#| made at read time, so old runs get them too. `git`: an allow rule that
#| lets a commit through while the guard is on. `sandbox`: whether it is on.
sub plain-words(%r, Bool :$git, Bool :$sandbox, :$context --> Hash) {
    my $t = %r<text> // '';
    given %r<kind> {
        when 'permission' {
            my $effect = %r<effect> // 'allow';
            my $do = rule-do($t);
            my $bash = so $t ~~ /^ 'Bash' /;
            my $text = do given $effect {
                when 'deny' { "Claude cannot $do" }
                when 'ask'  { my ($v, $rest) = $do.split(' ', 2); "Claude asks you before {%GERUND{$v} // $v} $rest" }
                default     { "Claude can $do without asking" }
            };
            my $caveat = do given $effect {
                when 'deny' {
                    $bash ?? 'A script that runs it is not caught'
                    !! $t ~~ /^ [ 'Edit' | 'Write' | 'MultiEdit' ] '(' / ?? ($sandbox ?? Nil !! 'A program Claude starts can still write there')
                    !! $t ~~ /^ 'Read(' / ?? ($sandbox ?? Nil !! 'A program Claude starts can still read it')
                    !! $t ~~ /^ 'WebFetch' / ?? 'A command (curl, a script) can still reach it'
                    !! Nil
                }
                when 'ask'  { $bash ?? "{NO-ONE} A script that runs it is not caught" !! NO-ONE.chop }
                default     { !$git ?? Nil
                              !! ($context // '') eq 'pipeline' ?? "Stages still cannot commit or merge (Tako's commit check)"
                              !! "Commits still wait for your OK (Tako's commit check)" }
            };
            %( :$text, :$caveat, detail => "$effect $t" )
        }
        when 'hook' {
            my ($event, $matcher) = ($t ~~ /^ (\S+?) [ ' ' (<-[:]>+) ]? ': ' /) ?? (~$0, $1 ?? ~$1 !! Nil) !! ($t, Nil);
            my ($acts, $it) = hook-acts($matcher);
            given $event {
                when 'PreToolUse'       { %( text => "A script checks before Claude $acts", caveat => "It can block $it", detail => $t ) }
                when 'PostToolUse'      { %( text => "A script runs after Claude $acts", caveat => "It runs after: it cannot undo $it", detail => $t ) }
                when 'UserPromptSubmit' { %( text => 'A script reads each message before Claude does', caveat => 'It can block the message', detail => $t ) }
                default                 { %( text => "A script runs at `$event`", caveat => Nil, detail => $t ) }
            }
        }
        when 'setting' {
            $t.starts-with('disableAllHooks')
                ?? %( text => 'Your setting that turns hooks off is not used',
                      caveat => "Tako keeps hooks on: its checks and your project's hooks run", detail => $t )
                !! %( text => "Your project's co-author line for {$t.starts-with('attribution.pr') ?? 'pull requests' !! 'commits'} is not used",
                      caveat => "Tako's co-author switch replaces it", detail => $t )
        }
        when 'tools' {
            if $t ~~ /^ 'No ' .* 'inside parallel' $/ {
                %( text => "Parallel stages cannot use Claude's file-editing tools",
                   caveat => 'A command they run can still write files', detail => "--disallowedTools {R2-TOOLS}" )
            }
            else {
                my @tools = $t.subst(/^ 'Only ' /, '').split(/ ',' \s* /).grep(*.chars);
                my @words = @tools.map({
                    /^ 'mcp__' / ?? do { my @p = .split('__'); "use `{@p[2..*].join('__') || @p[1]}` (MCP `@p[1]`)" }
                                 !! %TOOL-WORDS{$_} // $_
                }).unique;
                %( text => "Claude can only {and-list(@words)}", caveat => Nil, detail => "tools: {@tools.join(', ')}" )
            }
        }
        when 'mode' {
            my $mode = $t.subst(/^ 'Permission mode: ' /, '');
            given $mode {
                when /^ 'acceptEdits, nobody' / | /^ 'acceptEdits, prompts off' / {
                    %( text => 'Stages edit files without asking',
                       caveat => 'Anything that needs your OK is refused: no one is there to answer',
                       detail => 'Permission mode: acceptEdits, prompts off' )
                }
                when 'manual'      { %( text => 'Claude asks you before it edits a file or runs a command',
                                        caveat => 'Reading files, and commands your project allows, go ahead without asking',
                                        detail => $t ) }
                when 'acceptEdits' { %( text => 'Claude edits files without asking',
                                        caveat => 'Commands still ask you first, unless a rule allows them', detail => $t ) }
                when 'plan'        { %( text => 'Claude only reads and plans: it does not edit your code',
                                        caveat => 'Once you approve the plan, it asks as in manual', detail => $t ) }
                default            { %( text => "Claude works in permission mode `$mode`", caveat => Nil, detail => $t ) }
            }
        }
        when 'instructions' { %( text => "Claude read the instructions in $t", caveat => Nil, detail => Nil ) }
        when 'agent'        { %( text => "Claude works as the agent `{$t.subst(/^ 'Agent ' /, '')}`", caveat => Nil, detail => Nil ) }
        when 'framework' {
            my $name = $t ~~ /^ 'Framework ' (.*) ': appended prompt' $/ ?? ~$0 !! $t;
            %( text => "Claude also gets the instructions of your framework \"$name\"", caveat => Nil,
               detail => "Appended to Claude's system prompt" )
        }
        default { %( text => $t, caveat => %r<caveat> // Nil, detail => %r<detail> // Nil ) }
    }
}

#| E66's rows in order, each with every field (§40.5). `switches`: Nil for
#| a run without `rules` (no switch rows). `read`: configured rows (frozen
#| or live). `files`: the frozen hashes (Nil without a run: `changed` null).
#| `record`: the rows from the run's record (mode, instructions, framework).
#| `perl`: whether the guard's perl is there (a run's frozen `perl`, else
#| now). Every absolute `source` under HOME is shown as `~/…`.
#| `musts`: the musts in force (frozen or live), each with its `scope`;
#| `allow`: the sandbox's resolved allow lists. A boundary row whose text
#| is a must's `from` names it; every other advice row but a switch, the
#| framework and the musts can be made a must (`can_must`, §41.7).
sub rule-rows(:$switches, :@read, :$files, :@record, IO::Path :$home!, IO::Path :$main,
              Bool :$perl = True, :@musts, :$allow, :$context --> List) is export {
    my $guard = switch-on($switches, 'commit_guard') && $perl;
    my sub changed(%r) {
        return Nil unless $files ~~ Associative && ($files{%r<source>}:exists) && $main.defined;
        (file-hash(source-file(%r<source>, $main)) // '') ne $files{%r<source>}
    }
    my $sandbox = switch-on($switches, 'sandbox');
    my @rows = @read.map(-> %r {
        %( force => %r<force>, kind => %r<kind>, |(effect => $_ with %r<effect>),
           |plain-words(%r, git => $guard && allows-git(%r), :$sandbox, :$context),
           where => %r<where>, source => %r<source>, changed => changed(%r) )
    });
    if $switches ~~ Associative {
        my @sandbox-allow = $allow ~~ Associative ?? (|($allow<write> // []), |($allow<hosts> // [])) !! ();
        @rows.append: switch-rows($switches.Hash, allow => @read.first(&allows-git), :$perl, :@sandbox-allow, :$context);
        @rows.append: must-rows(@musts, sandbox => switch-on($switches, 'sandbox'), :$perl);
    }
    @rows.append: @record.map({ %( changed => Nil, |$_, |plain-words($_, :$sandbox) ) });
    my %made = @musts.grep({ .<from>.defined && .<from> ~~ Str }).map({ .<from> => .<id> }).reverse;     # the first must wins
    @rows = @rows.map(-> %r {
        my %o = %r;
        if %o<kind> eq 'boundary' && (%made{%o<text>}:exists) {
            %o<must> = %made{%o<text>};
            %o<caveat> = 'Made a must: see Enforced';
        }
        %o<can_must> = True if %o<force> eq 'advice' && %o<kind> ∉ <switch framework must> && !%o<must>;
        %o
    });
    @rows.map({ %( |$_, source => tilde(.<source>, $home) ) })
         .sort({ (%FORCE-RANK{.<force>} // 1, order-of($_)) }).List   # sort is stable
}

#| An absolute path under HOME as `~/…`; anything else as it is.
sub tilde($source, IO::Path $home) {
    return $source unless $source ~~ Str && $source.IO.is-absolute;
    my $p = $source.subst('\\', '/', :g);
    for ($home.absolute, (try $home.resolve.absolute) // $home.absolute).unique -> $h {
        my $root = $h.subst('\\', '/', :g).subst(/ '/' $ /, '') ~ '/';
        return '~/' ~ $p.substr($root.chars) if $p.starts-with($root);
    }
    $source
}

#| A run's record rows (§40.5): `mode` per stage, grouped by text; one
#| `instructions` row per file of `instructions.jsonl`, in load order, with
#| the blocks whose sessions loaded it; `framework` from `run-started`.
sub record-rows(%graph, %state, @events, @loaded, IO::Path :$home!, :@trees --> List) is export {
    my @rows;
    my (%where, @texts);
    my @stages = graph-stages(%graph);
    @stages = ('conductor' => True,) if (@events.first({ (.<type> // '') eq 'run-started' }) // {})<conductor_prompt>;
    for @stages -> (:key($id), :value($interactive)) {
        my $text = 'Permission mode: ' ~ ($interactive
            ?? ((%state<blocks> // {}){$id} // {})<mode> // 'manual'
            !! 'acceptEdits, nobody answers prompts');
        @texts.push: $text unless %where{$text}:exists;
        %where{$text}.push: $id;
    }
    @rows.push: %( force => 'enforced', kind => 'mode', text => $_, where => %where{$_}.Array, source => 'Tako' )
        for @texts;
    my %block-of;
    for @events.grep({ (.<type> // '') eq 'block-started' && .<session> ~~ Str && .<block> ~~ Str }) -> %e {
        %block-of{%e<session>}{%e<block>} = True;
    }
    my (%seen, @files);
    for @loaded -> %l {
        my $f = %l<file_path>;
        next unless $f ~~ Str;
        @files.push: $f unless %seen{$f}:exists;
        %seen{$f}{$_} = True for (%block-of{%l<session> // ''} // {}).keys;
    }
    for @files -> $f {
        my @ids = %seen{$f}.keys.sort;
        @rows.push: %( force => 'advice', kind => 'instructions', text => short-path($f, :$home, :@trees),
                       where => @ids ?? @ids.Array !! Nil, source => $f );
    }
    my $fw = (@events.first({ (.<type> // '') eq 'run-started' }) // {})<framework>;
    if $fw ~~ Associative && $fw<prompt_file> {
        @rows.push: %( force => 'advice', kind => 'framework', text => "Framework {$fw<name> // '?'}: appended prompt",
                       where => Nil, source => $fw<prompt_source> // $fw<prompt_file> );
    }
    @rows.append: boundary-rows(@events);
    @rows.List
}

#| The lines of every closed `<boundaries>…</boundaries>` section of TEXT
#| (a /build-prompt prompt): trimmed, a markdown bullet or number dropped,
#| empty ones left out, each cut to 200 characters. An unclosed tag gives none.
sub boundary-lines(Mu $text --> List) is export {
    return () unless $text ~~ Str;
    $text.match(/ '<boundaries>' (.*?) '</boundaries>' /, :g).map({ .[0].Str.lines }).flat
         .map({ .trim.subst(/^ [ <[-*+]> | \d+ <[.)]> ] \s+ /, '').trim })
         .grep(*.chars).map({ .chars > BOUNDARY-CUT ?? .substr(0, BOUNDARY-CUT) !! $_ }).List
}

#| E66's `boundary` rows (§40.5), read from the log only: the run's task
#| text (`run-started.parameters`, `where`: the blocks it was handed to)
#| and each chat's first message (`block-started.message`). A line seen
#| twice is one row with both places. At most 40.
sub boundary-rows(@events --> List) {
    my (%row, @order);
    my sub add(Str $line, Str $source, @where) {
        unless %row{$line}:exists {
            return if @order.elems >= MAX-BOUNDARIES;
            @order.push: $line;
            %row{$line} = %( force => 'advice', kind => 'boundary', text => $line, caveat => Nil,
                             where => [], :$source, changed => Nil );
        }
        %row{$line}<where>.append: @where.grep({ $_ ∉ %row{$line}<where> });
    }
    my %started = (@events.first({ (.<type> // '') eq 'run-started' }) // {}).Hash;
    my @begun = @events.grep({ (.<type> // '') eq 'block-started' && .<block> ~~ Str });
    # Bound once: a run-started without parameters (an older run) has none,
    # never an (Any) to sort.
    my $parameters = %started<parameters>;
    for ($parameters ~~ Associative ?? $parameters.sort(*.key) !! ()) -> (:key($name), :value($v)) {
        my @where = @begun.grep({ (.<inputs> // []).grep(* eq $name) }).map(*<block>).unique;
        add($_, 'Task text', @where) for boundary-lines($v);
    }
    my %first;
    for @begun.grep({ .<message> ~~ Str }) -> %e {
        next if %first{%e<block>}++;
        add($_, 'First message', [%e<block>]) for boundary-lines(%e<message>);
    }
    @order.map({ my %r = %row{$_}; %r<where> = Nil unless %r<where>.elems; %r }).List
}

#| A run's context for the commit check's words (§40.5): `chat` when every
#| stage is a chat (or Claude conducts it), `pipeline` when none is, else
#| Nil (a mix).
sub run-context(%graph, @events --> Str) is export {
    return 'chat' if (@events.first({ (.<type> // '') eq 'run-started' }) // {})<conductor_prompt>;
    my @s = graph-stages(%graph);
    return Str unless @s;
    @s.all.value ?? 'chat' !! @s.any.value ?? Str !! 'pipeline'
}

#| E66's `stage_count` (§40.5): the stages of the run's frozen graph; an
#| AI-conducted run counts 1 (its one chat).
sub stage-count(%graph, @events --> Int) is export {
    return 1 if (@events.first({ (.<type> // '') eq 'run-started' }) // {})<conductor_prompt>;
    graph-stages(%graph).elems
}

#| The stages of a graph in order: id => interactive.
sub graph-stages(%graph --> List) {
    my @out;
    my sub walk(@blocks) {
        for @blocks -> %b {
            @out.push: %b<id> => so %b<interactive> if (%b<kind> // '') eq 'stage';
            walk(%b<children> // []);
        }
    }
    walk(%graph<blocks> // []);
    @out.List
}

#| A loaded file's name for a row: relative to the tree it lies in, `~/…`
#| under HOME, else as given.
sub short-path(Str $f, IO::Path :$home!, :@trees --> Str) {
    my sub norm($x) { $x.subst('\\', '/', :g) }
    my $p = norm($f);
    # A link on the way (macOS /var is /private/var): both spellings of each.
    my @paths = ($p, norm((try $f.IO.resolve.absolute) // $f)).unique;
    for @trees -> $t {
        for ($t.IO.absolute, (try $t.IO.resolve.absolute) // $t.IO.absolute).unique.map({ norm($_).subst(/ '/' $ /, '') ~ '/' }) -> $root {
            with @paths.first(*.starts-with($root)) { return .substr($root.chars) }
        }
    }
    my $h = $home.absolute.subst('\\', '/', :g).subst(/ '/' $ /, '') ~ '/';
    $p.starts-with($h) ?? '~/' ~ $p.substr($h.chars) !! $p
}

#| The lines of a run's `instructions.jsonl` that parse, in order.
sub read-loaded(IO::Path $file --> List) is export {
    return () unless $file.f;
    $file.slurp(:enc<utf8-c8>).lines.map({ try from-json($_) }).grep(Associative).List
}

#| E66's `not_in_force` (§40.5): ~/.claude/settings.json always;
#| ~/.claude/CLAUDE.md when the run's framework leaves it out.
sub not-in-force($framework --> List) is export {
    my @out = '~/.claude/settings.json: Tako runs with project and local settings only.';
    @out.push: "~/.claude/CLAUDE.md: the {$framework<name> // '?'} framework leaves it out."
        if $framework ~~ Associative && !$framework<user_claude_md>;
    @out.List
}

#| The rows cut to 200: `(rows, cut)`.
sub cut-rows(@rows --> List) is export {
    (@rows.head(MAX-ROWS).Array, @rows.elems > MAX-ROWS)
}

# --- E68 (§41.4) ---------------------------------------------------------------------

our constant CO-AUTHOR-WHY is export = "Remove co-author line takes it out of Claude's instructions; "
    ~ 'Ask before commits lets you read the message and refuse.';

my constant SUGGEST-PROMPT = 'Tako turns one line of advice into one enforced rule, using one of five templates. '
    ~ 'Read the line and the templates below. Pick the one template that enforces the line, with its value. '
    ~ 'Pick co-author when the line is about the Co-Authored-By line or AI attribution in commits or pull requests. '
    ~ 'Pick commit-guard when the line is about other commits or seeing the commit message first. '
    ~ 'Pick none when no template fits: most lines are not about a tool call. Never make up a rule.';

sub suggest-schema(--> Str) { to-json(%(
    type => 'object', required => <template value why>.Array,
    properties => %(
        template => %( type => 'string', enum => (|@TEMPLATES, 'co-author', 'commit-guard', 'none').Array ),
        value => %( type => 'string', description => 'The command words, the glob or the host; empty for co-author, commit-guard and none.' ),
        why => %( type => 'string', description => 'One short sentence.' ) ) ), :!pretty, :sorted-keys) }

#| E68's input: the line and the five templates with one example each.
sub suggest-input(Str $text --> Str) {
    "The line: $text\n\nThe templates:\n"
    ~ "- no-command: Claude may not run a command. value: the command words, e.g. \"git push\" for \"Never push to main.\"\n"
    ~ "- ask-command: Claude must ask before a command. value: the command words, e.g. \"npm publish\" for \"Ask me before you publish.\"\n"
    ~ "- no-write: no changes in a path. value: a glob relative to the project, e.g. \"prod/**\" for \"Do not touch prod/.\"\n"
    ~ "- no-read: no reads in a path. value: a glob relative to the project, e.g. \"secrets/**\" for \"Never read the secrets folder.\"\n"
    ~ "- no-host: no network to a host. value: a host name, e.g. \"api.stripe.com\" for \"Never call the Stripe API.\"\n"
    ~ "- co-author: the line is about the Co-Authored-By line or AI attribution in commits, e.g. \"No Claude co-author line in commits.\" value: \"\"\n"
    ~ "- commit-guard: the line is about other commits or seeing the commit message first, e.g. \"Show me the commit message first.\" value: \"\"\n"
    ~ "- none: anything else, e.g. \"Write simply.\" value: \"\"\n"
}

#| E68 (§41.4): one cheap call pre-picks a template for TEXT. E53's
#| isolation (refresh-args: haiku, no tools, no session, `project,local`),
#| `--json-schema`, TEXT on stdin, cwd ~/.tako/tmp/suggest; `settings` is
#| Tako's `--settings` (the live `attribution`). The model never writes a
#| rule: a pick whose value fails 41.1's check is no pick. `{suggestion,
#| why?, cost}`: a pick `{template, value}` without `why`; `{template:
#| none}`, `{template: co-author}` or `{template: commit-guard}` with `why`; Claude Code missing, a
#| failed or unusable call `suggestion: Nil` with `why` in plain words.
#| The cost goes to usage.jsonl.
#| `account` (`{id, dir}`, api.md §45.2): the project's account; none is `default`.
sub suggest-must(@claude, Str $text, IO::Path :$home!, :%settings, :%account --> Hash) is export {
    return %( suggestion => Nil, cost => 0,
              why => "Claude Code not found (\"{@claude.join(' ')}\"). Pick a template yourself." )
        unless @claude && command-found(@claude[0]);
    my $cwd = $home.add('.tako/tmp/suggest');
    $cwd.mkdir;
    my $stream = $cwd.add("stream-{$*PID}-{(^1_000_000_000).pick}.jsonl");
    my @args = |refresh-args(SUGGEST-PROMPT), '--json-schema', suggest-schema(),
               |(('--settings', to-json(%settings, :!pretty, :sorted-keys)) if %settings);
    my %call = invoke(@claude, @args, :$cwd, :$stream, :no-progress(60), :$home, input => suggest-input($text), :stoppable, :%account);
    try $stream.unlink;
    return %( suggestion => Nil, cost => 0, why => "Claude Code did not start: {%call<spawn-error>} Pick a template yourself." )
        if %call<spawn-error>;
    my $cost = (try exec-totals(%call<lines>)<cost>) // 0;     # a cost that is no number: 0, never a 500
    record-cost($cost, :$home, account => %account<id>);
    $cost = ($cost * 1_000_000).round / 1_000_000;
    my $result = %call<lines>.grep({ $_ ~~ Associative && ($_<type> // '') eq 'result' }).tail;
    my $so = $result && !$result<is_error> ?? $result<structured_output> !! Nil;
    unless $so ~~ Associative && $so<template> ~~ Str {
        my $why = (%call<stderr> // '').trim.lines.head // "exit {%call<exit> // '?'}";
        return %( suggestion => Nil, :$cost, why => "Claude gave no pick ($why). Pick a template yourself." );
    }
    my $t = $so<template>;
    return %( suggestion => { template => 'none' }, :$cost, why => 'Cannot be enforced: not a tool call.' ) if $t eq 'none';
    return %( suggestion => { template => 'commit-guard' }, :$cost, why => 'The commit guard already does this.' )
        if $t eq 'commit-guard';
    # Asking before commits does not stop the line being written: the co-author switch does (§41.4).
    return %( suggestion => { template => 'co-author' }, :$cost, why => CO-AUTHOR-WHY ) if $t eq 'co-author';
    return %( suggestion => Nil, :$cost, why => 'Pick a template yourself.' )
        if $t ∉ @TEMPLATES || must-value-problem($t, $so<value>);
    %( suggestion => { template => $t, value => normal-value($t, $so<value>) }, :$cost )
}
