#| The projects one `tako serve` serves (docs/api.md §9.1, ADR-009): the
#| folders with a `.git` folder named by `--repo`, by `~/.tako/projects.json`
#| and by Claude Code's session history. Rebuilt from the files on every
#| call; nothing is cached. Also the agents an `agent` parameter can name
#| (E15) and the live text of a stage's stream (E12).
unit module Tako::Projects;

use JSON::Fast;
use Tako::Worktree;
use Tako::Framework;
use Tako::Grammar;
use Tako::State;

#| A project is a folder with a `.git` folder: a worktree's `.git` file
#| and a subfolder of a repository do not count.
sub is-project(IO::Path $dir --> Bool) is export {
    so (try $dir.d && $dir.add('.git').d)
}

#| The id of a project: its real path with every character that is not a
#| letter or digit written as `-`, as Claude Code names its folders.
sub project-id(Str $path --> Str) is export {
    $path.subst(/<-[a..zA..Z0..9]>/, '-', :g)
}

sub local-time(Instant $t --> Str) { DateTime.new($t).local.truncated-to('second').Str }

#| The newest `*.jsonl` directly in `dir`, or Nil.
sub newest-session(IO::Path $dir) {
    return Nil unless $dir.d;
    ((try $dir.dir(test => *.ends-with('.jsonl')).grep(*.f).eager) // ()).sort(-*.modified).head
}

#| The `cwd` of the first line in a session file's head (64 KB) that has
#| a top-level `cwd`, or Nil.
sub session-cwd(IO::Path $file) {
    my $head = (try {
        my $fh = $file.open(:bin);
        LEAVE $fh.close;
        $fh.read(65536)
    }) // return Nil;
    for $head.decode('utf8-c8').split("\n") -> $line {
        next unless $line.starts-with('{');
        my $j = try from-json($line);
        return $j<cwd> if $j ~~ Associative && $j<cwd> ~~ Str && $j<cwd>.chars;
    }
    Nil
}

#| `~/.tako/projects.json`.
sub projects-file($home --> IO::Path) is export { $home.IO.add('.tako/projects.json') }

#| The framework a project's new runs get when none is chosen (api.md
#| §12.2, the maintainer 2026-11-26).
our $DEFAULT-FRAMEWORK is export = 'full';

#| `~/.tako/projects.json` as a hash; {} when it is missing or unreadable.
sub projects-json($home --> Hash) is export {
    my $file = projects-file($home);
    return {} unless $file.f;
    my $j = try from-json($file.slurp);
    $j ~~ Associative ?? $j.Hash !! {}
}

#| E13 `framework`: the name stored for the project at real path PATH in
#| `~/.tako/projects.json`, else `full`; `pipelines` instead when nothing
#| is stored and `full` has a problem (no ~/.claude/CLAUDE.md), so a fresh
#| install starts without a refusal and with every template (api.md §12.2,
#| amended 2026-11-27). A stored name is given as stored, even when it no
#| longer exists or has a problem.
sub project-framework(Str $path, :$home! --> Str) is export {
    my $map = projects-json($home)<frameworks>;
    my $name = $map ~~ Associative ?? $map{$path} !! Nil;
    return $name if $name ~~ Str && $name.chars;
    (find-framework($DEFAULT-FRAMEWORK, :$home) // {})<problem> ?? 'pipelines' !! $DEFAULT-FRAMEWORK
}

#| E23: stores NAME as the default framework of the project at real path
#| PATH, next to the project list (temporary file, then rename). The
#| caller checks the name. Returns Nil, or why it could not write.
sub set-project-framework(Str $path, Str $name, :$home! --> Str) is export {
    my $file = projects-file($home);
    my %j;
    if $file.e {
        my $j = try from-json($file.slurp);
        return "{$file.Str} cannot be read as a JSON object; fix or remove it." unless $j ~~ Associative;
        %j = $j.Hash;
    }
    return "{$file.Str}: \"frameworks\" is not an object; fix or remove it."
        if %j<frameworks>.defined && %j<frameworks> !~~ Associative;
    %j<frameworks> = %( |(%j<frameworks> // {}), $path => $name );
    write-projects($file, %j)
}

# --- Accounts of projects and pipelines (api.md §45.7, E83, E84) ---------------------

#| The keys PATH may be stored under: as given, and its real path.
sub path-keys(Str $path --> List) { ($path, |((try $path.IO.resolve.Str) // ())).unique.List }

#| E13 `account`: the account id stored for the project at PATH in
#| `~/.tako/projects.json` `accounts`, or Nil. JSON: the file as
#| `projects-json` read it (E33 passes its memo, api.md §46.2).
sub project-account(Str $path, :$home!, :$json = projects-json($home) --> Str) is export {
    my $map = $json<accounts>;
    return Str unless $map ~~ Associative;
    path-keys($path).map({ $map{$_} }).first(Str) // Str
}

#| E15 `account`: the account id saved for pipeline NAME of the project at
#| PATH (`pipeline_accounts`), or Nil. JSON as `project-account`.
sub pipeline-account(Str $path, Str $name, :$home!, :$json = projects-json($home) --> Str) is export {
    my $map = $json<pipeline_accounts>;
    return Str unless $map ~~ Associative;
    for path-keys($path) -> $k {
        my $p = $map{$k};
        return $p{$name} if $p ~~ Associative && $p{$name} ~~ Str;
    }
    Str
}

#| Every pipeline account of the project at PATH: name -> id.
sub pipeline-accounts(Str $path, :$home! --> Hash) is export {
    my $map = projects-json($home)<pipeline_accounts>;
    return {} unless $map ~~ Associative;
    my %out;
    for path-keys($path).reverse -> $k {
        my $p = $map{$k};
        %out{.key} = .value for ($p ~~ Associative ?? $p.pairs.grep({ .value ~~ Str }) !! ());
    }
    %out
}

#| `projects.json` as a hash to change, or why it cannot be (as E23).
sub projects-for-write(IO::Path $file --> Any) {
    return %() unless $file.e;
    my $j = try from-json($file.slurp);
    return "{$file.Str} cannot be read as a JSON object; fix or remove it." unless $j ~~ Associative;
    $j.Hash
}

#| E83: stores ID (Nil clears it) as the project's own account, keyed by
#| its real path PATH. The caller checks the id. Nil, or why it could not write.
sub set-project-account(Str $path, $id, :$home! --> Str) is export {
    my $file = projects-file($home);
    my $j = projects-for-write($file);
    return $j if $j ~~ Str;
    my %j = $j;
    return "{$file.Str}: \"accounts\" is not an object; fix or remove it."
        if %j<accounts>.defined && %j<accounts> !~~ Associative;
    my %m = (%j<accounts> // {}).Hash;
    if $id.defined { %m{$path} = $id } else { %m{$path}:delete }
    %j<accounts> = %m;
    write-projects($file, %j)
}

#| Why `~/.tako/projects.json` cannot be read for accounts, or Nil:
#| "<path> is not valid JSON; fix or delete it first" (api.md §45.2,
#| §45.7). An unreadable file is never "no saved account": E43 refuses a
#| rename, and a start or a schedule fire refuses rather than fall to
#| `default`. A missing file is fine.
sub projects-problem(:$home! --> Str) is export {
    my $file = projects-file($home);
    return Nil unless $file.e;
    my $j = $file.f ?? (try from-json($file.slurp)) !! Nil;
    $j ~~ Associative && (!$j<pipeline_accounts>.defined || $j<pipeline_accounts> ~~ Associative)
                      && (!$j<accounts>.defined || $j<accounts> ~~ Associative)
        ?? Nil !! "{$file.Str} is not valid JSON; fix or delete it first"
}

#| E84: saves ID (Nil clears it) as pipeline NAME's account in the project
#| at real path PATH. With `copy-to` (E43), NAME's entry is copied to that
#| name instead and kept under NAME too (api.md §45.7: a ready run that
#| still names the old pipeline resolves as before). Nil, or why it could
#| not write.
sub set-pipeline-account(Str $path, Str $name, $id, :$home!, Str :$copy-to --> Str) is export {
    my $file = projects-file($home);
    my $j = projects-for-write($file);
    return $j if $j ~~ Str;
    my %j = $j;
    return "{$file.Str}: \"pipeline_accounts\" is not an object; fix or remove it."
        if %j<pipeline_accounts>.defined && %j<pipeline_accounts> !~~ Associative;
    my %all = (%j<pipeline_accounts> // {}).Hash;
    my %p = (%all{$path} ~~ Associative ?? %all{$path} !! {}).Hash;
    with $copy-to {
        return Nil unless %p{$name}:exists;
        %p{$_} = %p{$name};
    }
    elsif $id.defined { %p{$name} = $id }
    else { %p{$name}:delete }
    if %p { %all{$path} = %p } else { %all{$path}:delete }
    %j<pipeline_accounts> = %all;
    write-projects($file, %j)
}

#| Writes `~/.tako/projects.json`: a temporary file, then rename. Nil, or
#| why it could not.
sub write-projects(IO::Path $file, %j --> Str) {
    my $tmp = $file.parent.add("projects.json.{$*PID}-{(^1_000_000_000).pick}.tmp");
    $file.parent.mkdir;
    $tmp.spurt(to-json(%j, :sorted-keys) ~ "\n");
    $tmp.rename($file);
    CATCH { default { try $tmp.unlink; return "Cannot write {$file.Str}: {.message}" } }
    Nil
}

#| The system temp folders (api.md §9.1): `/tmp`, `/var/folders` (macOS),
#| `$*TMPDIR` and `TMPDIR`, each also as its real path, without a trailing
#| separator. Never `/` itself.
sub system-temp-roots(--> List) is export {
    my @given = '/tmp', '/private/tmp', '/var/folders', '/private/var/folders', $*TMPDIR.Str,
                |(%*ENV<TMPDIR> // ());
    @given.grep(*.chars).map({ |($_, (try .IO.resolve.Str) // Empty) })
          .map(*.subst(/<[/\\]>+ $/, '')).grep(*.chars).unique.List
}

#| The temp folders E13 and E33 hide Claude Code's projects under. A
#| lexical, not an `our`: a package variable set from one precompiled
#| module is lost when another one that uses this module loads.
my @temp-roots = system-temp-roots();

#| Replaces the temp folders. The tests' scratch repositories live in the
#| system temp folder, so t/lib/TakoTest empties the list.
sub set-temp-roots(@roots) is export { @temp-roots = @roots }

#| Whether PATH is one of ROOTS or inside one (case-blind on Windows).
sub under-temp(Str $path, @roots = @temp-roots --> Bool) is export {
    my &f = $*DISTRO.is-win ?? *.fc !! *.Str;
    my $p = f($path);
    so @roots.map(&f).first(-> $r { $p eq $r || $p.starts-with($r ~ '/') || $p.starts-with($r ~ '\\') })
}

#| The project ids `~/.tako/projects.json` lists as `hidden` (E34).
sub hidden-ids($home --> Set) {
    my $h = projects-json($home)<hidden>;
    ($h ~~ Positional ?? $h.grep(Str) !! ()).Set
}

#| E34: records project ID as `hidden` in `~/.tako/projects.json`
#| (temporary file, then rename). Nothing else changes; Claude Code's
#| history is never touched. Nil, or why it could not write.
sub hide-project(Str $id, :$home! --> Str) is export {
    my $file = projects-file($home);
    my %j;
    if $file.e {
        my $j = try from-json($file.slurp);
        return "{$file.Str} cannot be read as a JSON object; fix or remove it." unless $j ~~ Associative;
        %j = $j.Hash;
    }
    return "{$file.Str}: \"hidden\" is not a list; fix or remove it."
        if %j<hidden>.defined && %j<hidden> !~~ Positional;
    %j<hidden> = [|(%j<hidden> // []).list.grep(* ne $id), $id];
    write-projects($file, %j)
}

#| The paths `~/.tako/projects.json` lists; an unreadable file lists none.
sub added-paths($home --> List) {
    my $file = projects-file($home);
    return () unless $file.f;
    my $j = try from-json($file.slurp);
    return () unless $j ~~ Associative && $j<projects> ~~ Positional;
    $j<projects>.grep(Str).List
}

#| One project as E13 lists it.
#| `used` is the modified time of the project's newest session file.
#| `brief`: only what E33's memo needs (id, name, path, and `used` for the order),
#| without the framework, worktree and git reads.
sub entry(IO::Path $real, Str $source, $home, $used?, Bool :$brief --> Hash) {
    my $u = $used // do with newest-session($home.IO.add('.claude/projects').add(project-id($real.Str))) {
        .modified
    };
    my %e = id => project-id($real.Str), name => $real.basename, path => $real.Str, :$source,
            used => ($u.defined ?? local-time($u) !! Any), instant => $u;
    return %e if $brief;
    %( |%e,
       framework => project-framework($real.Str, :$home),
       # api.md §45.7: the project's own account, null when none.
       account => project-account($real.Str, :$home) // Any,
       worktrees => worktree-count($real, home => $home.IO), orphans => orphans($real, home => $home.IO) )
}

#| E13: every project, once each, at its first source: `serve` (the
#| `--repo` folder, first), `added`, `claude`. After the first source:
#| `used` newest first, then those without by name. `serve` may be Nil.
#| Left out (api.md §9.1): a folder that is gone or has no `.git`; one
#| hidden by E34 (not `serve`); one from Claude Code's history under a
#| temp folder. `label` is `name`, or "<name> · <parent>" when two listed
#| projects share the name.
#| `brief`: each entry as `entry` gives it with `brief` (E33's memo).
#| `hidden`: projects hidden by E34 are listed too (E38, api.md §23.1).
sub list-projects(:$serve, :$home!, Bool :$brief, Bool :hidden($with-hidden) --> List) is export {
    my (@out, %seen);
    my $hidden = $with-hidden ?? set() !! hidden-ids($home);
    my sub add(IO::Path $dir, Str $source, $used?) {
        return unless is-project($dir);
        my $real = (try $dir.resolve) // return;
        return if $source ne 'serve' && project-id($real.Str) ∈ $hidden;
        return if $source eq 'claude' && under-temp($real.Str);
        my %e = entry($real, $source, $home, $used, :$brief);
        @out.push: %e unless %seen{%e<id>}++;      # on a clash the first wins
    }
    add($serve.IO.absolute.IO, 'serve') with $serve;
    my $first = @out.elems;
    add($_.IO, 'added') for added-paths($home).grep(*.IO.is-absolute);
    my $history = $home.IO.add('.claude/projects');
    if $history.d {
        for (try $history.dir.grep(*.d).eager) // () -> $folder {
            my $file = newest-session($folder) // next;
            my $cwd = session-cwd($file) // next;
            add($cwd.IO, 'claude', $file.modified) if $cwd.IO.is-absolute;
        }
    }
    my @rest = @out.splice($first);
    my @used = @rest.grep(*<used>.defined).sort(-*<instant>);
    my @none = @rest.grep(!*<used>.defined).sort(*<name>);
    my %handles = project-handles((|@out, |@used, |@none));
    # `instant` sorts across time zones; it is not part of the answer.
    my %names = (|@out, |@used, |@none).map(*<name>).Bag;
    my @all = (|@out, |@used, |@none).map({
        .<instant>:delete;
        .<handle> = %handles{.<id>}<handle>;
        .<label> = %names{.<name>} > 1 ?? "{.<name>} · {.<path>.IO.parent.basename}" !! .<name>;
        $_
    });
    unclaim-orphans(@all) unless $brief;
    @all.List
}

#| api.md §19.12: a worktree folder, `tako/*` branch or `refs/tako/<id>/`
#| pin of project P is no orphan when a run of that id in another listed
#| project names P in its `run-started.projects`. Removes those from each
#| entry's `orphans`.
sub unclaim-orphans(@entries) {
    for @entries -> %e {
        my %o := %e<orphans> // next;
        next unless %o<count>;
        my &claimed = -> $id { run-claimed(@entries, %e, $id) };
        %o<folders>  = %o<folders>.grep({ !claimed(.IO.basename) }).Array;
        %o<branches> = %o<branches>.grep({ !claimed(.substr(5)) }).Array;
        %o<pins>     = %o<pins>.grep({ !claimed(.split('/')[2]) }).Array;
        %o<count>    = %o<folders> + %o<branches> + %o<pins>;
    }
}

#| Whether a run `id` of another listed project than `e` names `e`'s path
#| in its `run-started.projects` (api.md §19.12).
sub run-claimed(@entries, %e, Str $id --> Bool) is export {
    so @entries.first({ .<id> ne %e<id> && names-path(.<path>.IO.add(".tako/runs/$id/events.jsonl"), %e<path>) })
}

#| Whether the `run-started` of the log names `path` in `projects`. It is
#| the first line, unless events that start nothing (@NOT-A-START, api.md
#| §17.1, §27.1) of a ready run come before it.
sub names-path(IO::Path $log, Str $path --> Bool) {
    return False unless $log.f;
    my $e = try {
        my $fh = $log.open;
        LEAVE $fh.close;
        my $found;
        for $fh.lines -> $line {
            my $j = try from-json($line);
            next unless $j ~~ Associative;
            next unless moves-run($j);
            $found = $j;
            last;
        }
        $found
    };
    so $e ~~ Associative && ($e<type> // '') eq 'run-started' && $e<projects> ~~ Associative
       && $e<projects>.values.first(* eq $path)
}

#| A folder name in `.tako` form (api.md §19.1): lower case, each run of
#| characters other than `a-z0-9` as one `-`, no `-` at either end.
sub handle-form(Str $name --> Str) {
    $name.lc.subst(/<-[a..z0..9]>+/, '-', :g).subst(/^ '-' | '-' $/, '', :g)
}

#| E13 `handle` of every project in `projects` (each `{id, name, path}`):
#| id -> `{handle, why}`, `handle` Nil and `why` the reason when the
#| project has none (api.md §19.1). Two projects with one handle each take
#| their parent folder in front; still clashing, neither has one.
sub project-handles(@projects --> Hash) is export {
    my %first = @projects.map({ .<id> => handle-form(.<name>) });
    my %count = %first.values.Bag;
    my %second = @projects.map({
        .<id> => %count{%first{.<id>}} > 1
            ?? handle-form("{.<path>.IO.parent.basename}-{.<name>}") !! %first{.<id>}
    });
    my %again = %second.values.Bag;
    my %out;
    for @projects -> %p {
        my $h = %second{%p<id>};
        if %again{$h} > 1 {
            my @same = @projects.grep({ %second{.<id>} eq $h }).map(*<path>.Str);
            %out{%p<id>} = %( handle => Nil, why => "two projects are called %p<name> ({@same.join(', ')})" );
        }
        elsif $h ~~ /^ 'turn-' \d+ $/ {
            # `<block>.<exec>.<handle>.diff` would be a turn's own diff file (api.md §19.6).
            %out{%p<id>} = %( handle => Nil,
                              why => "its folder name gives \"$h\", the name Tako gives a turn's diff file" );
        }
        elsif !Tako::Grammar.parse($h, :rule<name>) {
            %out{%p<id>} = %( handle => Nil,
                              why => "its folder name gives \"$h\", which a .tako file cannot use as a name" );
        }
        else { %out{%p<id>} = %( handle => $h, why => Nil ) }
    }
    %out
}

#| The project handles a .tako file may name, as Tako::Parse's
#| known-contracts takes them (api.md §19.1, syntax.md §10): handle => path
#| for every project in `projects` (E13 rows) that has one. A folder name
#| several projects share (`frontend` for /a/frontend and /b/frontend) maps
#| to a list of handle => path, so a check can say which handles to write;
#| the handle is undefined for a project that has none.
sub handle-paths(@projects --> Hash) is export {
    my %handles = project-handles(@projects);
    my %first = @projects.map({ handle-form(.<name>) }).Bag;
    my %out;
    my %shared;
    for @projects -> %p {
        my $h = %handles{%p<id>}<handle>;
        %out{$h} = %p<path>.Str if $h.defined;
        my $word = handle-form(%p<name>);
        next unless %first{$word} > 1;    # its own folder name was not enough: shared
        my @words = $word, handle-form("{%p<path>.IO.parent.basename}-{%p<name>}");
        %shared{$_}.push: Pair.new($h, %p<path>.Str) for @words.unique.grep({ !$h.defined || $_ ne $h });
    }
    for %shared.kv -> $word, @list {
        %out{$word} //= @list.List if @list > 1;
    }
    %out
}

#| The handles a .tako file of a project may name (handle-paths over E13's
#| list, `serve` first): what known-contracts takes as `projects`. `{}`
#| without a HOME.
sub known-handles(:$serve, :$home --> Hash) is export {
    $home.defined ?? handle-paths(list-projects(:$serve, :$home, :brief)) !! {}
}

#| A path as E14 and E56 take it: absolute, or `~/...` under HOME (and
#| `~` alone when `bare` allows it). An IO::Path, or a Str saying why not.
sub given-path(Str $path, :$home!, Bool :$bare --> Any) {
    return "path must not contain a NUL character." if $path.contains("\0");
    return $home.IO if $bare && $path eq '~';
    return $home.IO.add($path.substr(2)) if $path.starts-with('~/');
    return $path.IO if $path.IO.is-absolute;
    "path must be absolute or start with ~/: $path"
}

#| E14 with one path: `add-projects` with that one. Returns `project`
#| (as E13 lists it), `added` (True when the file was written), or `error`.
sub add-project(Str $path, :$serve, :$home! --> Hash) is export {
    my %r = add-projects(($path,), :$serve, :$home);
    %r<error> ?? %r !! %( project => %r<projects>[0], added => so %r<added> )
}

#| The most paths one E14 takes (api.md §35.3).
our $MAX-ADD is export = 50;

#| E14 (api.md §9.1, §35.3): adds PATHS (each absolute or `~/...`) to
#| `~/.tako/projects.json` and takes their ids off `hidden` (E34). All or
#| nothing: when one is refused nothing is written and `error` names every
#| refusal. Already listed ones are not written again. One write (a
#| temporary file, then rename). Returns `projects` (as E13 lists them, in
#| the order given, once each) and `added` (those written), or `error`.
sub add-projects(@paths, :$serve, :$home! --> Hash) is export {
    return %( error => "paths must hold 1 to $MAX-ADD paths; it has {+@paths}." )
        unless 1 <= @paths <= $MAX-ADD;
    my (@real, @refused);
    for @paths -> $path {
        my $dir = given-path($path, :$home);
        if $dir ~~ Str { @refused.push: $dir; next }
        my $shown = (try $dir.resolve.Str) // $dir.Str;
        if is-project($dir) { @real.push: $dir.resolve }
        else { @refused.push: "$shown is not a git repository (it has no .git folder)." }
    }
    return %( error => @refused.unique.join(' ') ) if @refused;
    @real = @real.unique(:as(*.Str));
    my @ids = @real.map({ project-id(.Str) });
    my %listed = list-projects(:$serve, :$home).map({ .<id> => $_ });
    my @new = @real.grep({ !%listed{project-id(.Str)} });
    return %( projects => @ids.map({ %listed{$_} }).List, added => () ) unless @new;

    my $file = projects-file($home);
    my %j;
    if $file.e {
        my $j = try from-json($file.slurp);
        return %( error => "{$file.Str} cannot be read as \{\"projects\": [...]\}; fix or remove it." )
            unless $j ~~ Associative && ($j<projects> // []) ~~ Positional;
        %j = $j.Hash;               # `frameworks` (E23) is kept
    }
    my @strs = @new».Str;
    my $new-ids = @strs.map(&project-id).Set;
    %j<projects> = [|(%j<projects> // []).list.grep({ $_ ∉ @strs }), |@strs];
    %j<hidden> = [%j<hidden>.list.grep(* ∉ $new-ids)] if %j<hidden> ~~ Positional;
    with write-projects($file, %j) { return %( error => $_ ) }
    %listed = list-projects(:$serve, :$home).map({ .<id> => $_ });
    my &row = -> IO::Path $real {
        %listed{project-id($real.Str)} // entry($real, 'added', $home).grep(*.key ne 'instant').Hash
    };
    %( projects => @real.map(&row).List, added => @new.map(&row).List )
}

#| The most entries one E56 answer holds (api.md §35.2).
our $MAX-FOLDERS is export = 200;

#| E56 (api.md §35.2): the subfolders of the folder PATH (absolute, `~` or
#| `~/...`), one level deep. Names starting with `.` are left out unless
#| PREFIX starts with `.`; PREFIX keeps names starting with it, case-blind;
#| REPOS keeps git repos only. Each entry: `name`, `path`, `git` (a `.git`
#| folder, as `is-project`), `listed` (the id in LISTED, real path => E13
#| id, of its real path, else Nil). Sorted by name, at most
#| $MAX-FOLDERS; `more` when cut. Writes nothing, runs no git. Returns
#| `{path, more, folders}`, or `error`.
sub list-folders(Str $path, Str :$prefix = '', Bool :$repos, :%listed, :$home! --> Hash) is export {
    my $dir = given-path($path, :$home, :bare);
    return %( error => $dir ) if $dir ~~ Str;
    my $shown = $dir.Str;
    $shown .= subst(/<[/\\]>+ $/, '') unless $shown ~~ /^ [<[A..Za..z]> ':']? <[/\\]>+ $/;
    $dir = $shown.IO;                                 # entries without `//` (`~/dev//`)
    return %( error => "No folder $shown." ) unless $dir.e;
    return %( error => "$shown is a file, not a folder." ) unless $dir.d;
    my @names = (try $dir.dir.map(*.basename).eager)
        // return %( error => "Cannot read the folder $shown: {$!.message}" );
    my $pre = $prefix.fc;
    @names = @names.grep({ $prefix.starts-with('.') || !.starts-with('.') })
                   .grep({ .fc.starts-with($pre) })
                   .sort({ .fc, $_ });
    my (@out, $more);
    for @names -> $name {
        my $entry = $dir.add($name);
        next unless try $entry.d;                     # a link to a folder counts
        my $git = is-project($entry);
        next if $repos && !$git;
        if @out == $MAX-FOLDERS { $more = True; last }
        my $real = $git ?? (try $entry.resolve.Str) !! Nil;
        @out.push: %( :$name, path => $entry.Str, :$git,
                      listed => ($real.defined ?? %listed{$real} // Any !! Any) );
    }
    %( path => $shown, more => so $more, folders => @out.List )
}

#| E15 `agents`: `claude` (built in, plain Claude Code), then the names of
#| `.claude/agents/*.md` in the project and in `~`, sorted, once each.
sub agent-names(IO::Path :$repo!, :$home --> List) is export {
    my @dirs = $repo.add('.claude/agents'), |($home.defined ?? $home.IO.add('.claude/agents') !! ());
    my @names = @dirs.grep(*.d).map({
        |((try .dir(test => *.ends-with('.md')).grep(*.f).eager) // ()).map(*.basename.subst(/ '.md' $ /, ''))
    });
    ('claude', |@names.grep(* ne 'claude').unique.sort).List
}

#| E12: what one stream line shows live, or Nil. A main-thread `assistant`
#| line with text or tool_use content gives `{"parts": [...]}`: `{"text"}`
#| as written, `{"tool", "about"}` the tool's name and one short line (the
#| file of Read, Edit, Write; the first 120 characters of a Bash command;
#| the pattern of Grep, Glob; "<subagent_type> — <description>" of Agent,
#| Task, at most 120 characters, plus `call`: its tool_use id). A chat's
#| `stream_event` with a `text_delta` gives `{"delta"}` (api.md §9.4).
#|
#| A subagent's lines (api.md §25.2), each keyed by `subagent` (its
#| `agent_id`, the `task_id` of the `task_*` lines), no state carried
#| between lines: `system/task_started` gives `started`, an `assistant`
#| line with a `parent_tool_use_id` gives `parts`, `task_progress` gives
#| `progress`, `task_notification` gives `ended`. Nothing else is shown.
sub live-message(Str $line --> Hash) is export {
    my $j = try from-json($line);
    return Nil unless $j ~~ Associative;
    given $j<type> // '' {
        when 'stream_event' {
            return Nil if $j<parent_tool_use_id>.defined;     # never a subagent's draft as the main one
            my $d = $j<event> ~~ Associative && $j<event><delta> ~~ Associative ?? $j<event><delta> !! {};
            return ($d<type> // '') eq 'text_delta' && $d<text> ~~ Str ?? %( delta => $d<text> ) !! Nil;
        }
        when 'system'    { return subagent-status($j) }
        when 'assistant' { }
        default          { return Nil }
    }
    my $content = $j<message> ~~ Associative ?? $j<message><content> !! Nil;
    return Nil unless $content ~~ Positional;
    my $sub = $j<parent_tool_use_id>.defined;
    return Nil if $sub && $j<agent_id> !~~ Str;
    my @parts = $content.grep(Associative).map({
        when (.<type> // '') eq 'text' && .<text> ~~ Str     { %( text => .<text> ) }
        when (.<type> // '') eq 'tool_use' && .<name> ~~ Str {
            my %p = tool-part(.<name>, .<input>);
            %p<call> = .<id> if !$sub && .<name> eq any(<Agent Task>) && .<id> ~~ Str;
            %p
        }
        default                                           { Empty }
    });
    return Nil unless @parts;
    $sub ?? %( subagent => $j<agent_id>, parts => @parts.Array ) !! %( parts => @parts.Array )
}

#| The E12 message of a `task_started`, `task_progress` or
#| `task_notification` line (api.md §25.2), or Nil.
sub subagent-status(%j --> Hash) {
    my $id = %j<task_id>;
    return Nil unless $id ~~ Str;
    my %u = %j<usage> ~~ Associative ?? %j<usage> !! {};
    given %j<subtype> // '' {
        when 'task_started' {
            my $prompt = %j<prompt> ~~ Str ?? %j<prompt> !! '';
            $prompt = $prompt.substr(0, 2000) ~ '…' if $prompt.chars > 2000;
            # api.md §34.3: the subagent that made the call (absent: the main
            # thread) and its depth (absent in older Claude Code: 1).
            %( subagent => $id, started => %( call => %j<tool_use_id> // Any, agent => %j<subagent_type> // Any,
                                              job => %j<description> // Any, :$prompt,
                                              |(parent => %j<parent_task_id> if %j<parent_task_id> ~~ Str),
                                              depth => %j<spawn_depth> ~~ Int ?? %j<spawn_depth> !! 1 ) )
        }
        when 'task_progress' {
            %( subagent => $id, progress => %( doing => %j<description> // Any, tokens => %u<total_tokens> // Any,
                                               tools => %u<tool_uses> // Any, ms => %u<duration_ms> // Any ) )
        }
        when 'task_notification' {
            %( subagent => $id, ended => %( status => %j<status> // Any, summary => %j<summary> // Any,
                                            tokens => %u<total_tokens> // Any, tools => %u<tool_uses> // Any,
                                            ms => %u<duration_ms> // Any ) )
        }
        default { Nil }
    }
}

sub tool-part(Str $name, $input --> Hash) {
    my %in = $input ~~ Associative ?? $input !! {};
    my $about = do given $name {
        when 'Read' | 'Edit' | 'Write' { %in<file_path> }
        when 'Bash'                    { %in<command> ~~ Str ?? %in<command>.substr(0, 120) !! Nil }
        when 'Grep' | 'Glob'           { %in<pattern> }
        # A subagent call: "<subagent_type> — <description>", or whichever is there.
        when 'Agent' | 'Task'          {
            my @said = (%in<subagent_type>, %in<description>).grep(Str);
            @said ?? @said.join(' — ').substr(0, 120) !! Nil
        }
        default                        { Nil }
    };
    $about ~~ Str ?? %( tool => $name, :$about ) !! %( tool => $name )
}
