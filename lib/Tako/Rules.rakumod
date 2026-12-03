use JSON::Fast;
use Tako::Claude;
use Tako::Framework;
use Tako::Git :on-path;

#| The rules a run or chat is under (docs/api.md §40, ADR-039): the two
#| switches and where each came from, the hooks they add to Tako's one
#| `--settings`, the rows read from the settings files and agents (frozen
#| in `run-started.rules`), and E66's rows. Reads files; starts nothing.
unit module Tako::Rules;

our @SWITCHES is export = <no_coauthor commit_guard>;

my constant MAX-ROWS = 200;
my constant HOOK-CUT = 300;
my constant R2-TOOLS = 'Edit,Write,NotebookEdit';
my constant MAX-BOUNDARIES = 40;
my constant BOUNDARY-CUT = 200;

our constant BAD-RULES is export = 'Rules take no_coauthor and commit_guard: true, false, or null to remove.';

# --- The switches (§40.1) -------------------------------------------------------

#| Where a scope's switches live: `mine` ~/.tako/rules.json, `project`
#| `<main folder>/.tako/rules.json` (never a worktree).
sub rules-path(Str $scope, IO::Path :$home!, IO::Path :$main --> IO::Path) is export {
    $scope eq 'mine' ?? $home.add('.tako/rules.json') !! $main.add('.tako/rules.json')
}

#| One rules file: `values` (the switches it sets, as Bool) and `problem`
#| (Nil, or why it is ignored). A missing file sets nothing; so does one
#| that is no plain file (a committed link to /dev/zero or a FIFO would hang).
sub read-rules(IO::Path $file --> Hash) is export {
    return %( values => {}, problem => Nil ) unless $file.f;
    my $j = try from-json($file.slurp);
    return %( values => {}, problem => "{$file.absolute} is not valid JSON; it is ignored." )
        unless $j ~~ Associative;
    %( values => %( @SWITCHES.grep({ $j{$_} ~~ Bool }).map({ $_ => $j{$_} }) ), problem => Nil )
}

#| The switches as they resolve now: the project's file, then the personal
#| one, then on. `switches` (name -> {on, from}) and `problem` (the files
#| that do not parse, or Nil). Without `main`: personal and default only.
sub resolve-switches(IO::Path :$main, IO::Path :$home! --> Hash) is export {
    my %mine = read-rules(rules-path('mine', :$home));
    my %proj = $main.defined ?? read-rules(rules-path('project', :$home, :$main)) !! %( values => {}, problem => Nil );
    my %switches = @SWITCHES.map(-> $k {
        $k => (%proj<values>{$k}:exists) ?? %( on => %proj<values>{$k}, from => 'project' )
           !! (%mine<values>{$k}:exists) ?? %( on => %mine<values>{$k}, from => 'mine' )
           !! %( on => True, from => 'default' )
    });
    my @problems = (%proj<problem>, %mine<problem>).grep(*.defined);
    %( :%switches, problem => (@problems ?? @problems.join(' ') !! Nil) )
}

#| Why E67's body cannot be written, or Nil: only `scope`, `project` and
#| the switches, each true, false or null, and at least one switch.
sub rules-body-problem(%body --> Str) is export {
    return BAD-RULES if %body.keys.grep({ $_ ∉ (|@SWITCHES, 'scope', 'project') });
    return BAD-RULES unless %body.keys.grep(* ∈ @SWITCHES);
    return BAD-RULES if @SWITCHES.grep({ (%body{$_}:exists) && %body{$_}.defined && %body{$_} !~~ Bool });
    Nil
}

#| E67's write: each switch of `changes` set, or removed when undefined
#| (JSON null); the file's other keys kept. A temporary file, then rename.
#| A file that does not parse is replaced. The caller holds the server lock.
sub write-rules(IO::Path $file, %changes --> Nil) is export {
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
     |@args.map({ $_ ~~ /^ <[\w-]>+ $/ ?? $_ !! sh-quote($_) })).join(' ')
}

#| The keys a run's frozen `rules` add to every Claude process's
#| `--settings`: always the `InstructionsLoaded` hook writing to
#| `instructions` and `disableAllHooks: false`; `attribution` when
#| `no_coauthor` is on; the commit guard when `commit_guard` is on. A run
#| without `rules` (before §40, imported) gets nothing.
sub rule-settings($rules, IO::Path :$instructions!, IO::Path :$hook = hook-path() --> Hash) is export {
    return {} unless $rules ~~ Associative;
    my %hooks = InstructionsLoaded => [%( hooks => [%( type => 'command',
        command => hook-command($hook, 'instructions', $instructions.absolute) ),] ),];
    %hooks<PreToolUse> = [%( matcher => 'Bash', hooks => [%( type => 'command',
        command => hook-command($hook, 'commit-guard') ),] ),] if switch-on($rules, 'commit_guard');
    %( disableAllHooks => False, :%hooks, |attribution-settings($rules) )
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

#| `run-started.rules` (api.md §40.4): the switches as they resolve now,
#| the configured rows (at most 200, then `cut`), the files' hashes, and
#| `perl: false` when the guard's perl is not on PATH (it cannot run).
sub freeze-rules(IO::Path :$main!, IO::Path :$home!, :@performers, :$managed = managed-settings(),
                 Bool :$perl = perl-found() --> Hash) is export {
    my %switches = resolve-switches(:$main, :$home)<switches>;
    my %c = configured-rows(:$main, :$home, :%switches, :@performers, :$managed);
    my @read = %c<read>.list;
    my $cut = @read.elems > MAX-ROWS;
    %( |%switches, files => %c<files>, read => @read.head(MAX-ROWS).Array, :$cut, |(perl => False unless $perl) )
}

#| Whether perl, which runs Tako's hook, is on PATH now.
sub perl-found(--> Bool) is export { so on-path('perl') }

# --- E66 (§40.5) --------------------------------------------------------------------

# Each group (enforced, advice) starts with its switch rows.
my %ORDER = 'switch:commit_guard' => 0, 'switch:no_coauthor' => 0, mode => 1, 'permission:deny' => 2,
            'permission:ask' => 3, 'permission:allow' => 4, hook => 5, setting => 7, tools => 8,
            instructions => 9, agent => 10, boundary => 11, framework => 12;

sub order-of(%r --> Int) {
    %ORDER{"%r<kind>:{%r<name> // %r<effect> // ''}"} // %ORDER{%r<kind>} // 99
}

#| Whether an allow rule lets a commit through without the guard.
sub allows-git(%r --> Bool) {
    %r<kind> eq 'permission' && (%r<effect> // '') eq 'allow'
        && so %r<text> ~~ /^ 'Bash' [ $ | '(' \s* [ '*' | 'git' [ <[\s:*]> | ')' ] ] ] /
}

#| The two switch rows of E66 (§40.5). `allow`: the first rule that lets
#| git through, for the caveat of a guard that is off. `perl`: whether the
#| guard's perl was found (frozen at start); without it the guard cannot
#| run and its row is not labelled enforced.
sub switch-rows(%switches, :$allow, Bool :$perl = True --> List) {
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
    (%( force => $runs ?? 'enforced' !! 'advice', kind => 'switch', name => 'commit_guard',
        text => $runs ?? 'Commits ask first: yes' !! 'Commits ask first: no',
        caveat => $runs ?? 'It sees the command, not what a script runs'
               !! %g<on> ?? 'perl not found: the guard cannot run'
               !! $allow ?? "$allow<source> allows $allow<text>: commits go through"
               !! 'Commits still ask unless a rule allows git',
        where => Nil, source => source(%g), changed => Nil ),
     %( force => 'advice', kind => 'switch', name => 'no_coauthor',
        text => %n<on> ?? 'Co-author line: removed' !! 'Co-author line: Claude adds it',
        caveat => %n<on> ?? "Removed from Claude's instructions; Claude could still write one" !! Nil,
        where => Nil, source => source(%n), changed => Nil )).List
}

#| E66's rows in order, each with every field (§40.5). `switches`: Nil for
#| a run without `rules` (no switch rows). `read`: configured rows (frozen
#| or live). `files`: the frozen hashes (Nil without a run: `changed` null).
#| `record`: the rows from the run's record (mode, instructions, framework).
#| `perl`: whether the guard's perl is there (a run's frozen `perl`, else
#| now). Every absolute `source` under HOME is shown as `~/…`.
sub rule-rows(:$switches, :@read, :$files, :@record, IO::Path :$home!, IO::Path :$main,
              Bool :$perl = True --> List) is export {
    my $guard = switch-on($switches, 'commit_guard') && $perl;
    my sub changed(%r) {
        return Nil unless $files ~~ Associative && ($files{%r<source>}:exists) && $main.defined;
        (file-hash(source-file(%r<source>, $main)) // '') ne $files{%r<source>}
    }
    my @rows = @read.map(-> %r {
        my $caveat = %r<kind> eq 'setting'
            ?? "Overridden by Tako: {%r<text>.starts-with('disableAllHooks') ?? 'hooks stay on' !! 'no co-author line'}"
            !! $guard && allows-git(%r) ?? "Tako's hook still asks before a commit" !! Nil;
        %( force => %r<force>, kind => %r<kind>, |(effect => $_ with %r<effect>), text => %r<text>,
           :$caveat, where => %r<where>, source => %r<source>, changed => changed(%r) )
    });
    if $switches ~~ Associative {
        @rows.append: switch-rows($switches.Hash, allow => @read.first(&allows-git), :$perl);
    }
    @rows.append: @record.map({ %( caveat => Nil, changed => Nil, |$_ ) });
    @rows.map({ %( |$_, source => tilde(.<source>, $home) ) })
         .sort({ (.<force> eq 'enforced' ?? 0 !! 1, order-of($_)) }).List   # sort is stable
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
sub boundary-lines($text --> List) is export {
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
    for ((%started<parameters> // {}) ~~ Associative ?? %started<parameters>.sort(*.key) !! ()) -> (:key($name), :value($v)) {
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
