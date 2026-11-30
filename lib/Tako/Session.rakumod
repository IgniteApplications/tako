#| Claude Code sessions as Tako reads them (docs/api.md §8, ADR-008): find
#| the repository's session files, read one into its ordered agent calls,
#| and import it as a finished run, a template and a ready run.
#|
#| Session files run to many MB, so they are read line by line; a line that
#| is not a JSON object (a write in progress) is skipped. The format is
#| Claude Code's (2.1.332), not a public contract.
unit module Tako::Session;

use JSON::Fast;
use Tako::Runs;
use Tako::EventLog;
use Tako::Runner;
use Tako::Worktree;

# --- Finding sessions -------------------------------------------------------------

#| ~/.claude/projects/<dir>: <dir> is the repository's real path with every
#| character that is not a letter or digit written as `-`.
sub project-dir(IO::Path :$repo!, :$home! --> IO::Path) is export {
    my $real = $repo.resolve.absolute;
    $home.IO.add('.claude/projects').add($real.subst(/<-[a..zA..Z0..9]>/, '-', :g))
}

#| The folders Claude Code keeps the repository's sessions in (it keys them
#| by cwd): its own, plus one per worktree (runner.md §12, "Sessions"):
#| Tako's in `~/.tako/worktrees/<project-id>/` (the encoded folder, then
#| `-<run-id>`), those of runs made before (`<dir>--tako-worktrees-<id>`)
#| and Claude Code's `-w` ones (`<dir>--claude-worktrees-<name>`).
sub session-dirs(IO::Path :$repo!, :$home! --> List) is export {
    my $main = project-dir(:$repo, :$home);
    my $all = $main.parent;
    return () unless $all.d;
    my $name = $main.basename;
    my $tako = path-id(worktrees-home($repo, home => $home.IO)) ~ '-';
    (|($main.d ?? $main !! ()),
     |((try $all.dir.grep({ .d && .basename.starts-with("$name--tako-worktrees-" | "$name--claude-worktrees-" | $tako) })
                    .sort.eager) // ())).List
}

#| The repository's session files, its worktrees' too, newest (last written) first.
sub session-files(IO::Path :$repo!, :$home! --> List) is export {
    session-dirs(:$repo, :$home)
        .map({ |.dir(test => *.ends-with('.jsonl')).grep(*.f) })
        .sort(-*.modified).List
}

#| Every line of a JSON-lines file that is a JSON object, lazily.
sub json-lines(IO::Path $file) {
    gather for $file.lines(:enc<utf8-c8>) -> $line {
        next unless $line.starts-with('{');
        my $j = try from-json($line);
        take $j if $j ~~ Associative;
    }
}

#| One line of `tako sessions` (and E36): id, file, updated (last written,
#| local time), started (the first line with a time, local time; Nil
#| without), calls (the number of agent calls) and message (the first user
#| message, one line). Cheap on big files: once the message and the start
#| are known, only lines that can hold an agent call are parsed.
sub session-summary(IO::Path $file --> Hash) is export {
    my ($calls, $message, $started) = 0, Str, Str;
    for $file.lines(:enc<utf8-c8>) -> $line {
        next unless $line.starts-with('{');
        next if $message.defined && $started.defined
             && !($line.contains('tool_use') && $line.contains('"Agent"' | '"Task"'));
        my $j = try from-json($line);
        next unless $j ~~ Associative;
        my %l := $j;
        next if %l<isSidechain>;
        $started //= local-time($_) with instant(%l<timestamp>);
        if %l<type> eq 'assistant' { $calls += agent-calls(%l).elems }
        elsif %l<type> eq 'user' && !$message.defined { $message = user-text(%l) || Str }
    }
    %( id => $file.basename.subst(/ '.jsonl' $ /, ''), file => $file.absolute,
       updated => local-time(DateTime.new($file.modified)), :$started, :$calls,
       message => ($message // '').lines.head // '' )
}

# --- Reading one session ---------------------------------------------------------------

sub parts($content) { $content ~~ Positional ?? $content.grep(Associative).List !! () }

sub agent-calls(%l) {
    parts(%l<message><content>).grep({ .<type> eq 'tool_use' && (.<name> // '') eq any <Agent Task> }).List
}

sub text-of($content --> Str) {
    return $content if $content ~~ Str;
    parts($content).grep(*.<type> eq 'text').map({ .<text> // '' }).join("\n\n")
}

#| What the human typed in a user line, without tags Claude Code adds
#| (`<ide_selection>`, `<command-name>`, ...). Empty for tool results and
#| meta lines.
sub user-text(%l --> Str) {
    return '' if %l<isMeta>;
    my $content = %l<message><content>;
    return '' if parts($content).first(*.<type> eq 'tool_result');
    text-of($content).subst(/ '<' (<[\w-]>+) <-[>]>* '>' .*? '</' $0 '>' /, '', :g).trim
}

sub instant($ts) { $ts ~~ Str ?? (try DateTime.new($ts)) !! Nil }

#| The session as a list of agent calls in launch order. Returns id, file,
#| started and ended (DateTime of its first and last line), message (the
#| first user message) and calls. A call: id (tool_use id), type
#| (subagent_type), description, prompt, group (the launching assistant
#| message), started, ended, agent (agentId), result (text or Nil), writes
#| (its subagent used Edit, Write or NotebookEdit, or cannot be read).
sub read-session(IO::Path $file --> Hash) is export {
    my $folder = $file.parent.add($file.basename.subst(/ '.jsonl' $ /, ''));
    my (@calls, %by-id, %results, $first, $last, $message);
    for json-lines($file) -> %l {
        next if %l<isSidechain>;
        my $t = instant(%l<timestamp>);
        with $t {
            $first = $t if !$first || $t < $first;
            $last  = $t if !$last  || $t > $last;
        }
        if %l<type> eq 'assistant' {
            for agent-calls(%l) -> %c {
                my %in = %c<input> ~~ Associative ?? %c<input> !! {};
                my %call = id => %c<id>, type => %in<subagent_type> // 'general-purpose',
                           description => %in<description> // '', prompt => %in<prompt> // '',
                           group => %l<message><id> // %l<uuid> // %c<id>, started => $t;
                @calls.push: %call;
                %by-id{%c<id>} = %call;
            }
        }
        elsif %l<type> eq 'user' {
            if !$message {
                my $text = user-text(%l);
                $message = $text if $text;
            }
            for parts(%l<message><content>).grep(*.<type> eq 'tool_result') -> %r {
                next unless %by-id{%r<tool_use_id> // ''}:exists;
                %results{%r<tool_use_id>} = %( text => text-of(%r<content>), error => so %r<is_error>,
                                               time => $t, use => %l<toolUseResult> );
            }
        }
    }
    for @calls -> %call {
        my %r = %results{%call<id>} // {};
        my $use = %r<use> ~~ Associative ?? %r<use> !! {};
        %call<agent> = $use<agentId> // Str;
        my %sub = subagent($folder, %call<agent>);
        if $use<isAsync> {
            (%call<result>, %call<ended>) = %sub<result>, %sub<time>;
        }
        elsif %r && !%r<error> {
            (%call<result>, %call<ended>) = %r<text>, %r<time>;
        }
        %call<result> //= Str;
        %call<writes> = %sub<writes> // do {
            my $used = $use<toolsUsed>;
            $used ~~ Positional ?? so $used.first(* eq any <Edit Write NotebookEdit>) !! True
        };
    }
    %( id => $file.basename.subst(/ '.jsonl' $ /, ''), :$file, started => $first, ended => $last,
       message => $message // '', :@calls )
}

#| What `<session>/subagents/agent-<id>.jsonl` says: result and time (the
#| last SubagentHandback's `input.message`, else the last assistant text;
#| none unless `.meta.json` says `finished: true`, when it exists) and
#| writes (Nil when the file is missing).
sub subagent(IO::Path $folder, $agent --> Hash) {
    return {} unless $agent ~~ Str:D && $agent ~~ /^ <[\w-]>+ $/;
    my $file = $folder.add("subagents/agent-$agent.jsonl");
    return {} unless $file.f;
    my $meta = $folder.add("subagents/agent-$agent.meta.json");
    my $finished = !$meta.f || so (try from-json($meta.slurp))<finished>;
    my ($handback, $said, $writes) = Nil, Nil, False;
    for json-lines($file) -> %l {
        next unless %l<type> eq 'assistant';
        my $t = instant(%l<timestamp>);
        for parts(%l<message><content>) -> %c {
            if %c<type> eq 'tool_use' {
                $writes = True if (%c<name> // '') eq any <Edit Write NotebookEdit>;
                $handback = %( result => ~(%c<input><message> // ''), time => $t )
                    if (%c<name> // '') eq 'SubagentHandback';
            }
            elsif %c<type> eq 'text' && (%c<text> // '').trim {
                $said = %( result => %c<text>, time => $t );
            }
        }
    }
    my %out = :$writes;
    %out.append: ($handback // $said // {}).pairs if $finished;
    %out
}

# --- The import, as data -----------------------------------------------------------

#| Lower case; every run of other characters becomes one `-`; leading words
#| that do not start with a letter are dropped; at most `$words` words.
sub slug(Str $text, Int :$words --> Str) is export {
    my @w = $text.lc.comb(/<[a..z0..9]>+/);
    @w.shift while @w && @w[0] !~~ /^ <[a..z]>/;
    @w = @w.head($words) if $words;
    @w.join('-')
}

sub local-time(DateTime $t --> Str) { $t.local.truncated-to('second').Str }

#| The pipeline name: `--name`, else the slug of the first user message.
sub import-name(%session, $name --> Str) is export {
    return $name if $name.defined;
    my $s = slug(%session<message>, :4words);
    return $s if is-name($s);
    # The id is a file name when a path was given: keep only name characters.
    my $id = %session<id>.lc.comb(/<[a..z0..9]>/).head(8).join;
    $id ?? "session-$id" !! 'session'
}

#| Everything import writes, computed from the session (api.md §8.1, §8.3):
#| name, date (the session's), template, run-tako, ready, outputs (block
#| id -> text) and events (seq and time filled in).
sub import-plan(%session, Str :$name!, Str :$shown!, Str :$at! --> Hash) is export {
    my @calls = %session<calls>.list;
    my %taken = :task, :context;
    for @calls -> %c {
        my $s = slug(%c<description>, :4words) || 'call';
        my ($n, $try) = 1, $s;
        $try = "$s-{++$n}" while %taken{$try} || !is-name($try);
        %taken{$try} = True;
        %c<name> = $try;
        my $p = slug(%c<type>);
        # `agent` alone is a reserved word; an unnamed type is the default one.
        %c<performer> = is-name($p) ?? $p !! ($p ?? "agent-$p" !! 'general-purpose');
    }

    # Steps: the calls of one assistant message run side by side, unless
    # one of them edited files (R2: parallel stages are read-only).
    my @steps;
    for @calls -> %c {
        if @steps && @steps.tail.head<group> eq %c<group> { @steps.tail.push: %c.item }
        else { @steps.push: [%c.item] }
    }
    @steps = @steps.map({ .elems > 1 && !.first(*<writes>) ?? $_ !! |.map({ [$_] }) });

    my $date = %session<started>.local.Date;
    my @lines = "# Imported from Claude Code session {%session<id>.substr(0, 8)} ($date). Edit freely.",
                "pipeline {$name}(task: text, context: text = \"\") \{";
    my @previous;
    for @steps -> @s {
        my $inputs = ('task', 'context', |@previous).join(', ');
        my @stages = @s.map({ "stage {.<name>}: {.<performer>} <- $inputs" });
        if @s > 1 { @lines.append: '  parallel {', |@stages.map('    ' ~ *), '  }' }
        else      { @lines.push: '  ' ~ @stages.head }
        @previous = @s.map(*<name>);
    }
    @lines.push: '}';
    my $template = @lines.join("\n") ~ "\n";

    my $task = %session<message>;
    my $run-tako = "start $name \{\n  task {quoted($task)}\n  conductor session\n}\n\n$template";
    my $ready = "start $name \{\n  task {quoted($task)}\n}\n";

    # Events in time order; ties keep launch order, a start before its end.
    my @timed;
    my $final = %session<ended> // %session<started>;
    for @calls.kv -> $i, %c {
        my $start = %c<started> // %session<started>;
        @timed.push: [$start, 2 * $i, %( type => 'block-started', block => %c<name>, exec => 1,
            performer => %c<type>, |(session => $_ with %c<agent>), round => 1, message => %c<prompt> )];
        if %c<result>.defined {
            my $end = max($start, %c<ended> // $start);
            @timed.push: [$end, 2 * $i + 1, %( type => 'block-finished', block => %c<name>, exec => 1,
                duration => ($end.Instant - $start.Instant).round.Int )];
        }
        else {
            # The session's last line: when it was last known to be open.
            my $end = max($start, %session<ended> // $start);
            @timed.push: [$end, 2 * @calls + $i, %( type => 'block-failed', block => %c<name>, exec => 1,
                class => 'process-died', detail => 'imported: the session holds no result for this call' )];
        }
    }
    @timed = @timed.sort({ $^a[0].Instant <=> $^b[0].Instant || $^a[1] <=> $^b[1] });
    my $complete = !@calls.first({ !.<result>.defined });
    my $last = @timed ?? @timed.tail[0] !! %session<started>;
    $last = max($last, $final) unless $complete;
    my @events = [%session<started>, %( type => 'run-started', pipeline => $name, conductor => 'session',
                    parameters => { :$task, context => '' },
                    imported => { session => %session<id>, file => $shown, :$at } )],
                 |@timed.map({ [.[0], .[2]] }),
                 [$last, %( type => $complete ?? 'run-finished' !! 'run-stopped' )];
    my $seq = 0;
    @events = @events.map(-> [$t, %e] { %( seq => ++$seq, time => local-time($t), |%e ) });

    %( :$name, :$date, :$template, :$run-tako, :$ready, :@events,
       outputs => %( @calls.grep(*<result>.defined).map({ .<name> => .<result> }) ),
       stages => @calls.elems, parallels => @steps.grep(*.elems > 1).elems )
}

# --- The import, on disk -----------------------------------------------------------

#| `file` as `imported.file` shows it: `~` for the home folder.
sub shown-file(IO::Path $file, $home --> Str) {
    my $path = $file.absolute;
    my $h = $home.IO.absolute;
    $path.starts-with($h ~ $*SPEC.dir-sep) ?? '~/' ~ $path.substr($h.chars + 1).subst('\\', '/', :g) !! $path
}

sub remove-tree(IO::Path $p) {
    if $p.d && !$p.l { remove-tree($_) for $p.dir; $p.rmdir }
    elsif $p.e || $p.l { $p.unlink }
}

#| The session file SESSION names, or `error` (a text for the human). A
#| path (it has a `/` or `\\`, or ends in `.jsonl`) must exist; anything
#| else is a session id or a unique start of one.
sub find-session(Str $session, IO::Path :$repo!, :$home! --> Hash) is export {
    if $session.contains('/' | '\\') || $session.ends-with('.jsonl') {
        return $session.IO.f ?? %( file => $session.IO.absolute.IO ) !! %( error => "no such file: $session" );
    }
    my @files = session-files(:$repo, :$home);
    my @match = @files.grep({ .basename eq "$session.jsonl" }).List
              || @files.grep(*.basename.starts-with($session)).List;
    return %( file => @match.head ) if @match == 1;
    return %( error => "There is no session $session for {$repo.absolute}; see `tako sessions --repo "
                       ~ "{$repo.absolute}`." ) unless @match;
    %( error => "$session matches {+@match} sessions; give more of the id:\n"
                ~ @match.map({ '  ' ~ .basename.subst(/ '.jsonl' $ /, '') }).join("\n") )
}

#| Which runs of the repository were imported from which session: session
#| id -> run ids, sorted. Reads only the first line of each run's
#| `events.jsonl` (`run-started` with `imported.session`, api.md §8.1).
sub imported-runs(IO::Path $repo --> Hash) is export {
    my %by;
    for run-ids($repo) -> $id {
        my $log = runs-dir($repo).add("$id/events.jsonl");
        next unless $log.f;
        my $fh = (try $log.open(:r, :enc<utf8-c8>)) // next;
        my $first = $fh.get;
        $fh.close;
        next unless $first.defined && $first.starts-with('{');
        my $e = try from-json($first);
        next unless $e ~~ Associative && ($e<type> // '') eq 'run-started';
        my $session = $e<imported> ~~ Associative ?? $e<imported><session> !! Nil;
        %by{$session}.push: $id if $session ~~ Str:D;
    }
    %by.map({ .key => .value.sort.Array }).Hash
}

#| Writes the template `.tako/<name>.tako`, the imported run and the ready
#| run, all or nothing. Each run folder is built in `.tako/tmp/` and renamed
#| into `.tako/runs/`. Returns name, template, imported, ready (paths
#| relative to the repository), calls, parallels, missing (calls without a
#| result); or `exists` (every path in the way) and writes nothing.
#| `session`: the file as `read-session` gave it, when the caller has it.
sub import-session(IO::Path :$repo!, :$home!, IO::Path :$file!, Str :$name, :%session = read-session($file)
                   --> Hash) is export {
    die "{$file.absolute}: the session has no agent calls; nothing to import." unless %session<calls>;
    die "{$file.absolute}: the session has no time stamps; nothing to import." without %session<started>;
    my $n = import-name(%session, $name);
    my %plan = import-plan(%session, name => $n, shown => shown-file($file, $home), at => now-with-zone());
    my $tako = $repo.add('.tako');
    my %target = template => $tako.add("$n.tako"),
                 imported => runs-dir($repo).add("{%plan<date>}-{$n}-imported"),
                 ready    => runs-dir($repo).add("{Date.today}-$n");
    my sub shown(IO::Path $p) { $p.relative($repo).subst('\\', '/', :g) }
    my @in-the-way = <template imported ready>.map({ %target{$_} }).grep(*.e).map(&shown);
    return %( exists => @in-the-way ) if @in-the-way;

    my $tmp = $tako.add('tmp').add("import-{$*PID}-{(^1_000_000_000).pick}");
    my @moved;
    {
        $tmp.mkdir;
        my $imported = $tmp.add('imported');
        $imported.add('blocks').mkdir;
        $imported.add('run.tako').spurt(%plan<run-tako>);
        $imported.add("blocks/{.key}.1.output.md").spurt(.value) for %plan<outputs>.pairs;
        $imported.add('events.jsonl').spurt(%plan<events>.map({ event-line($_) ~ "\n" }).join);
        $tmp.add('ready').mkdir;
        $tmp.add('ready/run.tako').spurt(%plan<ready>);
        $tmp.add('template.tako').spurt(%plan<template>);

        runs-dir($repo).mkdir;
        ignore-runs($repo);
        # Another import may have taken a path since the check above: a
        # file rename would replace it, so look again, and on any failure
        # take back what was moved.
        # The template first and the ready run last: a kill in between never
        # leaves a ready run without its template.
        for $tmp.add('template.tako') => %target<template>, $imported => %target<imported>,
            $tmp.add('ready') => %target<ready> -> (:key($from), :value($to)) {
            die "Nothing written: {shown($to)} appeared during the import." if $to.e;
            # A file rename would replace a template another import just
            # moved in; a hard link never replaces, so the loser stops here.
            if $from.f { $from.link($to); $from.unlink } else { $from.rename($to) }
            @moved.push: $to;
        }
        CATCH { default { my $e = $_; remove-tree($_) for |@moved, $tmp; try $tako.add('tmp').rmdir; $e.rethrow } }
    }
    $tmp.rmdir;
    try $tako.add('tmp').rmdir;     # only when empty
    %( name => $n, calls => %session<calls>.elems, parallels => %plan<parallels>,
       missing => %session<calls>.grep({ !.<result>.defined }).elems,
       |%target.map({ .key => shown(.value) }) )
}
