#| Priority and to-dos per run and per pipeline (docs/api.md §48, ADR-047):
#| the rules a priority and a to-do op must meet (E86 to E89), and the
#| personal file `~/.tako/pipelines.json` that holds a pipeline's (E88,
#| E89, E15, E43, the copy at start). Runs keep theirs in their log; this
#| file is configuration, as statuses.json is: no fold reads it.
unit module Tako::Pipelines;

use JSON::Fast;
use Tako::State;

our constant MAX-TODOS is export = 100;
our constant MAX-TODO  is export = 200;

our constant PRIORITY-RULE is export = 'priority is high, medium, low, or null.';
our constant TEXT-RULE     is export = "A to-do is one line of 1 to {MAX-TODO} characters.";
our constant LIMIT-RULE    is export = "A list holds at most {MAX-TODOS} to-dos. Delete some done ones first.";
our constant GONE          is export = 'That to-do is gone: it was deleted, perhaps in another tab.';
our constant @OPS is export = <add edit check uncheck move delete>;

#| E86, E88: `(ok, priority)` from a body; `priority` must be there, one of
#| the levels or null.
sub body-priority($body --> List) is export {
    return (False, Nil) unless $body ~~ Associative && ($body<priority>:exists);
    my $p = $body<priority>;
    return (True, Nil) without $p;
    ($p ~~ Str && $p eq any(@PRIORITIES)) ?? (True, $p) !! (False, Nil)
}

#| A to-do's text (api.md §48.4): `(ok, text)`, trimmed, one line, 1 to
#| 200 characters (graphemes), no control character.
sub todo-text($given --> List) is export {
    return (False, Nil) unless $given ~~ Str;
    my $text = $given.trim;
    return (False, Nil) unless 1 <= $text.chars <= MAX-TODO && $text !~~ / <:Cc> | \v /;
    (True, $text)
}

#| One E87 or E89 op checked against the list it applies to (`@todos`,
#| each `{id, text, done}`; `%used`, every id this list ever used). Answers
#| `{status, error}` (400 or 409), `{todo, unchanged}` (nothing to write),
#| or `{todo, event}` (the `run-todo` fields to write; an `add` gets a new
#| id `t-` and 6 hex characters).
sub todo-change($body, @todos, :%used = {} --> Hash) is export {
    my &bad = -> $error { %( status => 400, :$error ) };
    return bad('op must be one of: ' ~ @OPS.join(', ') ~ ', like {"op": "add", "text": "Check mobile Safari"}.')
        unless $body ~~ Associative && $body<op> ~~ Str && $body<op> eq any(@OPS);
    my $op = $body<op>;
    my $text;
    if $op eq 'add' | 'edit' {
        my ($ok, $t) = todo-text($body<text>);
        return bad(TEXT-RULE) unless $ok;
        $text = $t;
    }
    if $op eq 'add' {
        return bad(LIMIT-RULE) if @todos.elems >= MAX-TODOS;
        my %taken = |%used, |@todos.map({ .<id> => True });
        my $id;
        repeat { $id = 't-' ~ (^16777216).pick.fmt('%06x') } while %taken{$id};
        return %( todo => $id, event => %( :$op, todo => $id, :$text ) );
    }
    my $id = $body<todo>;
    return bad('todo must be the id of a to-do, like {"op": "check", "todo": "t-3f9a1c"}.') unless $id ~~ Str;
    if $op eq 'move' {
        return bad('after must be the id of another to-do, or null for the top.')
            unless ($body<after>:exists) && (!$body<after>.defined || ($body<after> ~~ Str && $body<after> ne $id));
    }
    my $k = @todos.first(*<id> eq $id, :k) // return %( status => 409, error => GONE );
    my %t = @todos[$k];
    my %e = :$op, todo => $id;
    my $same = do given $op {
        when 'edit'    { %e<text> = $text; %t<text> eq $text }
        when 'check'   { so %t<done> }
        when 'uncheck' { !%t<done> }
        when 'delete'  { False }
        when 'move' {
            my $after = $body<after>;
            %e<after> = $after // Any;
            with $after {
                my $a = @todos.first(*<id> eq $after, :k) // return %( status => 409, error => GONE );
                $a == $k - 1
            }
            else { $k == 0 }
        }
    };
    $same ?? %( todo => $id, :unchanged ) !! %( todo => $id, event => %e )
}

# --- ~/.tako/pipelines.json (api.md §48.5) ----------------------------------------------

#| `~/.tako/pipelines.json`.
sub pipelines-file(IO() :$home! --> IO::Path) is export { $home.add('.tako/pipelines.json') }

#| The file read and checked: `{projects, problem}`. No file: no entries.
#| A FIFO is never opened; a folder, an unreadable file, one that is not a
#| JSON object or whose entries are not as §48.5 shows: `problem` ("<path>
#| …; fix or delete it first."), no entries, and the file is never written.
sub read-pipelines(IO() :$home! --> Hash) is export {
    my $file = pipelines-file(:$home);
    my $path = $file.absolute;
    my &bad = -> $what { %( projects => {}, problem => "$path $what; fix or delete it first." ) };
    return %( projects => {}, problem => Any ) unless $file.e || $file.l;
    return bad('is not a file') unless $file.f;
    my $bytes = try $file.slurp(:bin);
    return bad('cannot be read') without $bytes;
    my $j = try from-json($bytes.decode);
    return bad('is not valid JSON') unless $j ~~ Associative && (!$j<projects>.defined || $j<projects> ~~ Associative);
    for ($j<projects> // {}).kv -> $p, $pipes {
        return bad('is not valid JSON') unless $pipes ~~ Associative;
        for $pipes.kv -> $name, $entry {
            return bad('is not valid JSON') unless entry-ok($entry);
        }
    }
    %( projects => ($j<projects> // {}).Hash, problem => Any )
}

#| An entry as §48.5 shows it: `priority` a level or null, `todos` a list of
#| `{id, text, done}` with ids used once.
sub entry-ok($e --> Bool) {
    return False unless $e ~~ Associative;
    my $p = $e<priority>;
    return False if $p.defined && !($p ~~ Str && $p eq any(@PRIORITIES));
    my $t = $e<todos> // [];
    return False unless $t ~~ Positional;
    my %ids;
    so $t.list.all ~~ { $_ ~~ Associative && .<id> ~~ Str && !%ids{.<id>}++ && .<text> ~~ Str && .<done> ~~ Bool }
}

#| Pipeline `name`'s entry in project `project` (an E13 id), from what
#| `read-pipelines` gave: `{priority, todos}`, null and [] when none.
sub pipeline-entry(%read, Str $project, Str $name --> Hash) is export {
    my $e = ((%read<projects>{$project} // {}){$name}) // {};
    %( priority => $e<priority> // Any, todos => ($e<todos> // []).map({ %( id => .<id>, text => .<text>, done => .<done> ) }).Array )
}

#| The priority a run of pipeline `name` copies at start (api.md §48.3), or
#| Nil. Never dies: a broken file means no priority.
sub pipeline-priority(Str $project, Str $name, IO() :$home! --> Str) is export {
    my $p = (try pipeline-entry(read-pipelines(:$home), $project, $name)<priority>) // Str;
    $p ~~ Str ?? $p !! Str
}

#| Writes pipeline `name`'s entry (`{priority, todos}`) of project
#| `project`; an empty one (no priority, no to-dos) is removed, an empty
#| project too. Every other key is kept. A temporary file, then a rename.
#| The caller holds the server lock and has checked the file reads.
sub write-pipeline-entry(Str $project, Str $name, %entry, IO() :$home! --> Nil) is export {
    write-file(:$home, -> %projects {
        my %p = (%projects{$project} // {}).Hash;
        if %entry<priority>.defined || %entry<todos> { %p{$name} = clean(%entry) } else { %p{$name}:delete }
        if %p { %projects{$project} = %p } else { %projects{$project}:delete }
    });
}

#| E43 (api.md §48.5): pipeline `from`'s entry moves to `to`, the old key
#| removed. Nothing to move: nothing written. Dies on a broken file.
sub move-pipeline-entry(Str $project, Str $from, Str $to, IO() :$home! --> Nil) is export {
    my %r = read-pipelines(:$home);
    die %r<problem> with %r<problem>;
    return unless (%r<projects>{$project} // {}){$from}:exists;
    write-file(:$home, -> %projects {
        my %p = %projects{$project}.Hash;
        %p{$to} = %p{$from}:delete;
        %projects{$project} = %p;
    });
}

sub clean(%e --> Hash) {
    %( priority => %e<priority> // Any, todos => (%e<todos> // []).map({ %( id => .<id>, text => .<text>, done => so .<done> ) }).Array )
}

sub write-file(&change, IO() :$home! --> Nil) {
    my $file = pipelines-file(:$home);
    my %r = read-pipelines(:$home);
    die %r<problem> with %r<problem>;
    my $old = $file.f ?? from-json($file.slurp) !! {};
    my %j = $old.Hash;
    my %projects = (%j<projects> // {}).Hash;
    change(%projects);
    %j<version> //= 1;
    %j<projects> = %projects;
    $file.parent.mkdir;
    my $tmp = $file.parent.add(".{$file.basename}.{$*PID}-{(^1_000_000).pick}.tmp");
    $tmp.spurt(to-json(%j, :sorted-keys) ~ "\n");
    $tmp.rename($file);
    CATCH { default { try $tmp.unlink if $tmp && $tmp.e; .rethrow } }
}
