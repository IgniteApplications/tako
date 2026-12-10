#| The Files tab (api.md §49, ADR-048): a run's worktree or a project's
#| main folder, read only. E90 lists one folder, E91 reads one file as JSON
#| text, E92 sends an image by its first bytes, E93 searches with git grep,
#| E94 folds "changed by" from the diffs and streams a run already keeps.
#| Git runs only `ls-files`, `grep`, `diff` and `status`, each with a
#| timeout and argv only; nothing is written, no event, no stored state.
unit module Tako::Files;

use JSON::Fast;
use Tako::Git;
use Tako::GitPanel;
use Tako::Conductor;

our constant MAX-ENTRIES = 5_000;
our constant MAX-TEXT    = 1_048_576;
our constant MAX-IMAGE   = 10 * 1024 * 1024;
our constant MAX-MATCHES = 500;
our constant MAX-QUERY   = 200;
our constant CUT-LINE    = 300;
#| Seconds per git call (§49.2).
our $TIMEOUT = 10;

my constant PATH-RULE = 'A path is relative, with / between names and no . or .. parts.';
my constant SEARCH-RULE = 'Search for 1 to 200 characters on one line.';
my constant IMAGE-RULE = 'Tako shows only PNG, JPEG, GIF and WebP images.';

#| Variables that would point git elsewhere, and GPG_TTY (as §29.2).
my @UNSET = <GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GPG_TTY>;

#| One git call of the tab: detached, no prompts, a timeout. `literal`:
#| GIT_LITERAL_PATHSPECS=1 (every call but search, whose own pathspecs
#| need `:(exclude,literal)` magic).
sub files-git(IO::Path $root, *@args, Bool :$literal = True, Int :$max-lines --> Hash) {
    my %env = GIT_TERMINAL_PROMPT => '0', GCM_INTERACTIVE => 'never';
    %env<GIT_LITERAL_PATHSPECS> = '1' if $literal;
    git-call($root, |@args, :%env, unset => ($literal ?? @UNSET !! (|@UNSET, 'GIT_LITERAL_PATHSPECS')),
             timeout => $TIMEOUT, :detach, |(:$max-lines with $max-lines))
}

#| A failed call as §49.2 says: 409 "not a git repository any more" (as
#| E46), else 409 with git's text.
sub refused(IO::Path $root, Str $what, %r) {
    git-refuse("{$root.Str} is not a git repository any more.")
        if !$root.d || (%r<err> // '') ~~ /'not a git repository'/;
    git-refused($what, %r);
}

# --- Paths (§49.2) ---------------------------------------------------------------------

#| Why `p` is no path the tab takes, or Nil: relative, `/` between names,
#| no empty, `.` or `..` part, no NUL, at most 4,096 bytes.
sub path-problem($p --> Str) is export {
    return PATH-RULE unless $p ~~ Str && $p.defined && $p.chars && !$p.contains("\0") && $p.encode('utf8-c8').elems <= 4096;
    return PATH-RULE if $p.split('/').grep({ $_ eq '' | '.' | '..' });
    return PATH-RULE if $*DISTRO.is-win && $p.contains('\\' | ':');
    Nil
}

#| The first part of `path` (itself included) that is a link, or Nil.
sub link-on-the-way(IO::Path $root, Str $path --> Str) {
    my @parts = $path.split('/');
    for 1 .. @parts -> $n {
        my $p = @parts.head($n).join('/');
        return $p if $root.add($p).l;
    }
    Nil
}

#| 403 unless `path` resolves inside `root` (§49.2): a link out, or a
#| folder link on the way, is refused and never followed.
sub check-inside(IO::Path $root, Str $path) is export {
    my $r = $root.resolve.absolute;
    my $q = $root.add($path).resolve;
    # Rakudo before 2026.11 leaves a link to nothing unresolved: follow it by hand
    # (a link loop stays a link, and is never read).
    for ^40 { last unless $q.l; $q = $q.readlink.absolute.IO.resolve }
    my $p = $q.absolute;
    return if $p.starts-with($r ~ '/') || ($*DISTRO.is-win && $p.starts-with($r ~ '\\'));
    my $link = link-on-the-way($root, $path) // $path;
    git-refuse("$link points outside this folder; Tako does not follow it.", status => 403);
}

#| Where a link points, as it is written, or Nil.
sub link-target(IO::Path $p --> Str) { (try $p.readlink.Str) // Str }

#| A time as E90 gives it: whole seconds in the local zone.
sub stamp(Instant $t --> Str) { DateTime.new($t.Num.floor, timezone => $*TZ).Str }

# --- The listing (§49.3) -----------------------------------------------------------------

#| Every name `git ls-files --cached --others --exclude-standard` gives
#| now: path -> `cached` or `other` (untracked). A tracked file deleted
#| from the folder is still in it (the index has it); callers check the disk.
sub tree-listing(IO::Path $root --> Hash) is export {
    my %r = files-git($root, 'ls-files', '-z', '-t', '--cached', '--others', '--exclude-standard');
    refused($root, 'ls-files', %r) unless %r<exit> == 0;
    my %paths;
    for %r<out>.split("\0") -> $e {
        next unless $e.chars > 2;
        %paths{$e.substr(2)} //= $e.starts-with('? ') ?? 'other' !! 'cached';
    }
    %paths
}

#| The ignored names (§49.3): `git ls-files --others --ignored
#| --exclude-standard --directory`; a folder ends in `/`.
sub ignored-listing(IO::Path $root --> List) is export {
    my %r = files-git($root, 'ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory');
    refused($root, 'ls-files', %r) unless %r<exit> == 0;
    %r<out>.split("\0").grep(*.chars).List
}

#| The changed files of the tree (§49.1): path -> `modified`, `new`,
#| `deleted` or `conflict`. A worktree: `git diff --name-status <base>`
#| plus its untracked files (`listing`), its linked folders (`links`) left
#| out. The main folder: uncommitted changes, as E46.
sub tree-changes(IO::Path $root, %listing, Str :$base, :@links --> Hash) is export {
    my %out;
    if $base.defined {
        my %r = files-git($root, 'diff', '--name-status', '-z', '--no-renames', '--no-ext-diff', $base, '--');
        refused($root, 'diff', %r) unless %r<exit> == 0;
        my @f = %r<out>.split("\0");
        for @f.batch(2) -> ($status, $path?) {
            next unless $path.defined && $path.chars;
            %out{$path} = do given $status.substr(0, 1) {
                when 'A' { 'new' }
                when 'D' { 'deleted' }
                when 'U' { 'conflict' }
                default  { 'modified' }
            };
        }
        %out{.key} //= 'new' for %listing.grep(*.value eq 'other');
        my sub linked(Str $path) { so @links.first(-> $l { $path eq $l || $path.starts-with("$l/") }) }
        %out = %out.grep({ !linked(.key) });
    }
    else {
        my %r = files-git($root, 'status', '--porcelain=v2', '-z', '--untracked-files=all', '--no-renames');
        refused($root, 'status', %r) unless %r<exit> == 0;
        for parse-status(%r<out>)<files>.list -> %f {
            %out{%f<path>} = %f<conflicted>                                      ?? 'conflict'
                          !! (%f<tree> // '') eq 'untracked' || (%f<index> // '') eq 'added' ?? 'new'
                          !! (%f<tree> // '') eq 'deleted' || (%f<index> // '') eq 'deleted' ?? 'deleted'
                          !! 'modified';
        }
    }
    %out
}

#| E90's `entries` of folder `dir` ('' the top), at most MAX-ENTRIES:
#| folders first, then files and links, by name, case-insensitive. A
#| folder counts its changed files below it (`changed`); an ignored name
#| is greyed (`ignored`), never listed inside.
sub folder-entries(IO::Path $root, Str $dir, %listing, @ignored, %changes --> Hash) is export {
    my $prefix = $dir ?? "$dir/" !! '';
    my (%folders, %files, %ignored);
    for %listing.keys -> $path {
        next unless $path.starts-with($prefix);
        my $rest = $path.substr($prefix.chars);
        with $rest.index('/') -> $i { %folders{$rest.substr(0, $i)} = True }
        else { %files{$rest} = True }
    }
    for @ignored -> $raw {
        my $folder = $raw.ends-with('/');
        my $path = $folder ?? $raw.chop !! $raw;
        next unless $path.starts-with($prefix) && $path.chars > $prefix.chars;
        my $rest = $path.substr($prefix.chars);
        with $rest.index('/') -> $i { %folders{$rest.substr(0, $i)} //= True }
        else { %ignored{$rest} = $folder }
    }
    my @entries;
    for %folders.keys -> $name {
        next if %ignored{$name}:exists;
        my $p = $root.add("$prefix$name");
        if $p.l { %files{$name} = True; next }       # a tracked folder replaced by a link
        next unless $p.d;
        my $below = "$prefix$name/";
        @entries.push: %( :$name, kind => 'folder', changed => %changes.keys.grep(*.starts-with($below)).elems );
    }
    for %ignored.kv -> $name, $folder {
        my $p = $root.add("$prefix$name");
        @entries.push: $p.l ?? %( :$name, kind => 'link', target => link-target($p), ignored => True )
                     !! %( :$name, kind => ($folder || $p.d ?? 'folder' !! 'file'), ignored => True );
    }
    for %files.keys -> $name {
        next if %folders{$name}:exists && !$root.add("$prefix$name").l;
        my $p = $root.add("$prefix$name");
        if $p.l { @entries.push: %( :$name, kind => 'link', target => link-target($p) ); next }
        next unless $p.f;                              # deleted: E94 and E46 have it
        @entries.push: %( :$name, kind => 'file', size => $p.s, mtime => stamp($p.modified),
                          change => %changes{"$prefix$name"} // Any );
    }
    my @sorted = @entries.sort({ ($^a<kind> eq 'folder' ?? 0 !! 1) <=> ($^b<kind> eq 'folder' ?? 0 !! 1)
                                 || $^a<name>.fc cmp $^b<name>.fc || $^a<name> cmp $^b<name> });
    %( entries => @sorted.head(MAX-ENTRIES).Array, truncated => @sorted.elems > MAX-ENTRIES )
}

#| 404 unless `dir` is a folder the listing reaches (§49.2: listed only).
sub check-folder(IO::Path $root, Str $dir, %listing) is export {
    my $prefix = "$dir/";
    return if %listing.keys.first(*.starts-with($prefix)) && $root.add($dir).d && !$root.add($dir).l;
    git-refuse("There is no folder $dir here, or git ignores it.", status => 404);
}

#| 404 unless `path` is a name git lists now and is on disk (§49.2).
sub check-listed(IO::Path $root, Str $path, %listing) is export {
    my $p = $root.add($path);
    return if %listing{$path}:exists && ($p.l || $p.f);
    git-refuse("There is no file $path here, or git ignores it.", status => 404);
}

# --- One file (§49.4) -------------------------------------------------------------------------

#| The image kind of a file's first bytes, never its name: `png`, `jpeg`,
#| `gif`, `webp`, else Nil. SVG is text.
sub image-kind(Blob $b --> Str) is export {
    my @b = $b.subbuf(0, 16).list;
    return 'png'  if @b >= 8 && @b.head(8).List eqv (0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A);
    return 'jpeg' if @b >= 3 && @b.head(3).List eqv (0xFF, 0xD8, 0xFF);
    return 'gif'  if @b >= 6 && $b.subbuf(0, 6).decode('latin-1') eq 'GIF87a' | 'GIF89a';
    return 'webp' if @b >= 12 && $b.subbuf(0, 4).decode('latin-1') eq 'RIFF' && $b.subbuf(8, 4).decode('latin-1') eq 'WEBP';
    Nil
}

my %MIME = png => 'image/png', jpeg => 'image/jpeg', gif => 'image/gif', webp => 'image/webp';

#| Bytes as text, each byte that is not UTF-8 as U+FFFD: `(text, lossy)`.
sub decode-lossy(Blob $b --> List) is export {
    with try $b.decode('utf8') { return ($_, False) }
    my @out;
    my ($i, $start, $n) = 0, 0, $b.elems;
    my sub flush($to) {
        @out.push: ((try $b.subbuf($start, $to - $start).decode('utf8')) // $b.subbuf($start, $to - $start).decode('utf8-c8'))
            if $to > $start;
    }
    while $i < $n {
        my $c = $b[$i];
        my $len = $c < 0x80 ?? 1
               !! ($c +& 0xE0) == 0xC0 && $c >= 0xC2 ?? 2
               !! ($c +& 0xF0) == 0xE0 ?? 3
               !! ($c +& 0xF8) == 0xF0 && $c <= 0xF4 ?? 4 !! 0;
        my $ok = $len > 0 && $i + $len <= $n;
        if $ok && $len > 1 {
            for 1 ..^ $len -> $k { unless ($b[$i + $k] +& 0xC0) == 0x80 { $ok = False; last } }
        }
        if $ok && $len == 3 {
            my $d = $b[$i + 1];
            $ok = False if ($c == 0xE0 && $d < 0xA0) || ($c == 0xED && $d >= 0xA0);
        }
        if $ok && $len == 4 {
            my $d = $b[$i + 1];
            $ok = False if ($c == 0xF0 && $d < 0x90) || ($c == 0xF4 && $d >= 0x90);
        }
        if $ok { $i += $len; next }
        flush($i);
        @out.push: "\x[FFFD]";
        $start = ++$i;
    }
    flush($n);
    (@out.join, True)
}

#| The first `n` bytes of file `p` (all of it: no `n`); 409 when the
#| system refuses (a file only root may read), never a 500.
sub read-bytes(IO::Path $p, Str $path, Int $n? --> Blob) {
    my $fh = $p.open(:bin);
    git-refuse("Tako cannot read $path: {$fh.exception.message.split(': ').tail}.") unless $fh;
    LEAVE { $fh.close if $fh }
    $n.defined ?? $fh.read($n) !! $fh.slurp(:bin)
}

#| E91 (§49.4): one listed file. A link answers its target, never read;
#| a binary, image or too large file answers no text.
sub file-view(IO::Path $root, Str $path, %listing, %changes --> Hash) is export {
    check-listed($root, $path, %listing);
    check-inside($root, $path);
    my $p = $root.add($path);
    my %out = :$path, text => Any, lines => Any, binary => False, image => Any, too_large => False, lossy => False;
    return %( |%out, kind => 'link', target => link-target($p), change => %changes{$path} // Any ) if $p.l;
    my $size = $p.s;
    %out = |%out, kind => 'file', :$size, mtime => stamp($p.modified), change => %changes{$path} // Any;
    my $head = read-bytes($p, $path, 8000);
    %out<image> = image-kind($head) // Any;
    %out<binary> = so %out<image> || $head.first(0, :k).defined;
    return %out if %out<binary>;
    if $size > MAX-TEXT { %out<too_large> = True; return %out }
    my ($text, $lossy) = decode-lossy(read-bytes($p, $path));
    %( |%out, :$text, lines => $text.lines.elems, :$lossy )
}

#| E92 (§49.4): an image file's bytes and its type by its first bytes.
#| 400 for anything else (SVG and HTML included), 409 over 10 MiB.
sub image-file(IO::Path $root, Str $path, %listing --> Hash) is export {
    check-listed($root, $path, %listing);
    check-inside($root, $path);
    my $p = $root.add($path);
    git-refuse(IMAGE-RULE, status => 400) if $p.l;
    my $head = read-bytes($p, $path, 16);
    my $kind = image-kind($head) // git-refuse(IMAGE-RULE, status => 400);
    git-refuse('Too large to show; open it in your editor.') if $p.s > MAX-IMAGE;
    %( type => %MIME{$kind}, bytes => read-bytes($p, $path) )
}

# --- Search (§49.5) -----------------------------------------------------------------------------

#| Why `q` is no search (§49.5), or Nil: 1 to 200 characters, one line.
sub query-problem($q --> Str) is export {
    $q ~~ Str && $q.defined && 1 <= $q.chars <= MAX-QUERY && !$q.contains("\n" | "\r") && !$q.contains("\0") ?? Nil !! SEARCH-RULE
}

#| E93 (§49.5): `git grep` for the literal text `q` after `-e`, ignored
#| files never read, linked folders (`links`) left out. 500 matches (git
#| is stopped after), each line cut to 300 characters; 10 s.
sub search-tree(IO::Path $root, Str $q, Bool :$case, :@links --> Hash) is export {
    my @args = 'grep', '-z', '-n', '-I', '--untracked', '--no-color', '--fixed-strings', |('-i' unless $case),
               '-e', $q, '--', '.', |@links.map({ ":(exclude,literal)$_" });
    my %r = files-git($root, |@args, :!literal, max-lines => MAX-MATCHES + 1);
    refused($root, 'grep', %r) unless %r<exit> == 0 | 1 || %r<limited> || %r<timed-out>;
    my $out = %r<out>;
    my @lines = $out.split("\n");
    @lines.pop;                                       # after the last "\n": empty, or cut short
    my @matches;
    for @lines -> $l {
        my ($path, $n, $text) = $l.split("\0", 3);
        next unless $text.defined && $n ~~ /^ \d+ $/;
        next if $root.add($path).l;
        $text = $text.substr(0, CUT-LINE) ~ '…' if $text.chars > CUT-LINE;
        @matches.push: %( :$path, line => +$n, :$text );
    }
    my $truncated = @matches > MAX-MATCHES || %r<limited> ?? 'limit' !! %r<timed-out> ?? 'time' !! Any;
    @matches = @matches.head(MAX-MATCHES);
    %( :$q, case => so $case, matches => @matches.Array, files => @matches.map(*<path>).unique.elems, :$truncated )
}

# --- Changed by (§49.6) -------------------------------------------------------------------------

#| A path as git C-quotes it (`"sp\303\251cial.txt"`), unquoted.
sub unquote(Str $s --> Str) is export {
    return $s unless $s.starts-with('"') && $s.ends-with('"') && $s.chars >= 2;
    my $body = $s.substr(1, *-1);
    my $bytes = Buf.new;
    my $i = 0;
    my %esc = a => 7, b => 8, t => 9, n => 10, v => 11, f => 12, r => 13, '"' => 34, '\\' => 92;
    while $i < $body.chars {
        my $c = $body.substr($i, 1);
        if $c eq '\\' && $i + 1 < $body.chars {
            my $next = $body.substr($i + 1, 1);
            if $body.substr($i + 1, 3) ~~ /^ <[0..7]> ** 3 $/ { $bytes.push: :8($body.substr($i + 1, 3)); $i += 4; next }
            with %esc{$next} { $bytes.push: $_; $i += 2; next }
        }
        $bytes.append: $c.encode('utf8').list;
        $i++;
    }
    (try $bytes.decode('utf8')) // $bytes.decode('utf8-c8')
}

#| The files a diff names (§49.6 step 2): `+++ b/<path>`, `--- a/<path>`
#| when `+++` is /dev/null, `rename to <path>`; a binary or mode-only
#| change by its `Binary files` or `diff --git` line. Unquoted.
sub diff-paths(Str $diff --> List) is export {
    my @out;
    my %seen;
    my sub add($p) { @out.push: $p if $p.defined && $p.chars && !%seen{$p}++ }
    for $diff.split(/^^ <?before 'diff --git '>/, :skip-empty) -> $section {
        next unless $section.starts-with('diff --git ');
        my ($minus, $plus, $rename, $binary);
        for $section.lines -> $l {
            if    $l.starts-with('+++ ')        { $plus  = $l.substr(4) }
            elsif $l.starts-with('--- ')        { $minus = $l.substr(4) }
            elsif $l.starts-with('rename to ')  { $rename = unquote($l.substr(10)) }
            elsif $l.starts-with('Binary files ') && $l.ends-with(' differ') { $binary = $l }
            last if $l.starts-with('@@');
        }
        # Git ends a `---`/`+++` name holding a space with a tab (a tab in
        # the name itself is C-quoted), so a trailing tab is never the name's.
        my sub side(Str $x is copy, Str $lead) {
            $x .= subst(/ \t $/, '') if $x.defined;
            $x.defined && $x ne '/dev/null' ?? unquote($x).subst(/^ $lead /, '') !! Str
        }
        if $plus.defined || $minus.defined {
            add(side($plus, 'b/') // side($minus, 'a/'));
            next;
        }
        if $rename.defined { add($rename); next }
        if $binary.defined && $binary ~~ /^ 'Binary files ' (.+?) ' and ' (.+) ' differ' $/ {
            add(side(~$1, 'b/') // side(~$0, 'a/'));
            next;
        }
        my $head = $section.lines.head.substr('diff --git '.chars);
        if $head.starts-with('"') {
            add(unquote(~$0).subst(/^ 'b/' /, '')) if $head ~~ / ' ' ('"b/' .* '"') $ /;
        }
        elsif $head.starts-with('a/') && ($head.chars - 5) %% 2 {
            my $n = ($head.chars - 5) div 2;
            add($head.substr($n + 5)) if $head.substr(2, $n) eq $head.substr($n + 5) && $head.substr($n + 2, 3) eq ' b/';
        }
    }
    @out.List
}

#| The new and deleted files of a result diff (§49.6 `now` of a gone
#| run): path -> `new`, `deleted` or `modified`.
sub diff-now(Str $diff --> Hash) is export {
    my %out;
    for $diff.split(/^^ <?before 'diff --git '>/, :skip-empty) -> $section {
        next unless $section.starts-with('diff --git ');
        my @p = diff-paths($section);
        next unless @p;
        my @head = $section.lines.head(6);
        %out{@p[0]} = @head.first(*.starts-with('new file mode'))     ?? 'new'
                   !! @head.first(*.starts-with('deleted file mode')) ?? 'deleted' !! 'modified';
    }
    %out
}

my constant EDITS = <Edit Write MultiEdit>;

#| What a stream file says for E94 (§49.6 step 3): `tasks` (agent id ->
#| {tool_use, type} from `task_started`), `owner` (tool_use id -> '' for
#| the main thread, else the agent id of its line) and `calls` (each Edit,
#| Write, MultiEdit or NotebookEdit: `i` its line, `path` as named,
#| `agent` '' or the agent id).
sub stream-facts(@lines --> Hash) is export {
    my (%tasks, %owner, @calls);
    for @lines.kv -> $i, $raw {
        my $j = $raw ~~ Associative ?? $raw !! (try from-json($raw));
        next unless $j ~~ Associative;
        given $j<type> // '' {
            when 'assistant' {
                my $m = $j<message>;
                next unless $m ~~ Associative && $m<content> ~~ Positional;
                my $from = $j<parent_tool_use_id> ?? ($j<agent_id> // "\0") !! '';
                for $m<content>.grep(Associative) -> $c {
                    next unless ($c<type> // '') eq 'tool_use';
                    %owner{$c<id>} = $from if $c<id> ~~ Str;
                    my $in = $c<input> ~~ Associative ?? $c<input> !! {};
                    my $path = ($c<name> // '') eq any(EDITS) ?? $in<file_path>
                            !! ($c<name> // '') eq 'NotebookEdit' ?? $in<notebook_path> !! Nil;
                    @calls.push: %( :$i, :$path, agent => $from ) if $path ~~ Str && $path.chars;
                }
            }
            when 'system' {
                next unless ($j<subtype> // '') eq 'task_started' && $j<task_id> ~~ Str;
                %tasks{$j<task_id>} = %( tool_use => $j<tool_use_id> // Str,
                                         type => $j<subagent_type> ~~ Str && $j<subagent_type>.chars
                                                 ?? $j<subagent_type> !! 'subagent' );
            }
        }
    }
    %( :%tasks, :%owner, :@calls )
}

#| `path` relative to one of `roots`, or Nil when it is outside them.
sub relative-to(Str $p, @roots --> Str) {
    # A Windows path (`C:\…`) is compared with / between names.
    my $drive = so $p ~~ /^ <[A..Za..z]> ':'/;
    my $path = $drive ?? $p.subst('\\', '/', :g) !! $p;
    # A `..` part could leave the tree: dropped, as a path outside it is.
    return Nil if $path.split('/').first('..');
    return $path.subst(/^ ['./']+ /, '') unless $path.starts-with('/') || $drive;
    for @roots -> $r {
        my $root = ($drive ?? $r.subst('\\', '/', :g) !! $r).subst(/ '/' + $ /, '');
        return $path.substr($root.chars + 1) if $path.starts-with("$root/") && $path.chars > $root.chars + 1;
    }
    Nil
}

#| The `subagent_type` of `agent` and of its top subagent (walked up
#| through `task_started.tool_use_id` and the line holding that call,
#| §43.2 step 3): `(direct, top)`; '' for the main thread.
sub who(%facts, Str $agent --> List) {
    return ('', '') if $agent eq '';
    my $own = (%facts<tasks>{$agent} // {})<type> // 'subagent';
    my $at = $agent;
    my %walked;
    loop {
        last if %walked{$at}++;
        my $call = %facts<tasks>{$at} // last;
        my $owner = %facts<owner>{$call<tool_use> // ''} // last;
        return ($own, $call<type>) if $owner eq '';
        $at = $owner;
    }
    ($own, $own)
}

#| The performer's name of graph block `id`: an agent or skill by name, a
#| parameter by the run's value; Nil when the graph does not say.
sub performer-of(%graph, Str $id, %parameters --> Str) {
    my sub find(@blocks) {
        for @blocks -> $b {
            return $b if ($b<id> // '') eq $id;
            with find(($b<children> // []).list) { return $_ }
        }
        Nil
    }
    my $b = find((%graph<blocks> // []).list) // return Str;
    my $p = $b<performer> // return Str;
    return $p if $p ~~ Str;
    return Str unless $p ~~ Associative;
    ($p<kind> // '') eq 'parameter' ?? (%parameters{$p<name>} // $p<name>) !! $p<name> // Str
}

#| Every block id of the graph by its conductor agent name `stage-<id>`.
sub stage-names(%graph --> Hash) {
    my %out;
    my sub walk(@blocks) { for @blocks -> $b { %out{stage-agent-name($b<id>)} = $b<id> if $b<id> ~~ Str; walk(($b<children> // []).list) } }
    walk((%graph<blocks> // []).list);
    %out
}

#| The file name stem of block `id`, as the runner writes it.
sub stem(Str $id, $exec --> Str) { "{$id.subst('/', '--', :g)}.$exec" }

#| E94's fold (§49.6), pure: one `by` list per file from the events, the
#| diff files (`diffs`, basename -> the paths diff-paths gives), the
#| stream files (`streams`, basename -> stream-facts) and what is on disk
#| now (`now`, path -> modified/new/deleted; `after`, the hand edits after
#| the end commit). `key` is the project ('' home, else a handle), `main`
#| whether the tree is a main folder, `roots` the tree's absolute paths,
#| `working` the executions that work now (`{block, exec, turn, from}`).
sub changed-by(@events, :%graph, Str :$key = '', Bool :$main, :%diffs, :%streams, :@roots,
               :%now, :@after, :@working --> List) is export {
    my $conducted = so (@events.first({ (.<type> // '') eq 'run-started' }) // {})<conductor_prompt>;
    my %parameters = ((@events.first({ (.<type> // '') eq 'run-started' }) // {})<parameters> // {}).Hash;
    my %stages = stage-names(%graph);
    # Executions, in log order: block, exec, where it works, its start
    # index, its performer, whether it is a chat, its first block-finished
    # and its turn starts.
    my (@execs, %exec-at);
    for @events.kv -> $i, %e {
        my $k = "{%e<block> // ''}\0{%e<exec> // ''}";
        given %e<type> {
            when 'block-started' {
                next unless %e<block> ~~ Str && %e<exec>.defined;
                %exec-at{$k} = @execs.elems;
                @execs.push: %( block => %e<block>, exec => +%e<exec>, where => %e<project> // '', at => $i,
                                performer => %e<performer> // Str, chat => (%e<turn>:exists), finished => Nil,
                                turns => (%e<turn>:exists ?? [%( turn => +%e<turn>, from => %e<stream> // 0, at => $i ),] !! []) );
            }
            when 'block-continued' {
                my $x = @execs[%exec-at{$k} // next];
                $x<turns>.push: %( turn => +%e<turn>, from => %e<stream> // 0, at => $i ) if %e<turn>:exists;
            }
            when 'block-finished' {
                my $x = @execs[%exec-at{$k} // next];
                $x<finished> //= %e;
            }
        }
    }
    # Step 1: an execution that began before a run-rewound naming its block is skipped.
    my @rewinds = @events.kv.map(-> $i, %e { %e<type> eq 'run-rewound' ?? %( :$i, blocks => (%e<blocks> // []).list.Set ) !! Empty });
    @execs = @execs.grep(-> %x { !@rewinds.first({ .<i> > %x<at> && .<blocks>{%x<block>} }) });

    my %by;          # path -> [by]
    my sub entry(Str $kind, %x, $turn, $stage, $agent) {
        %( :$kind, block => %x<block> // Any, exec => %x<exec> // Any, turn => $turn // Any,
           stage => $stage // Any, agent => $agent // Any )
    }
    my sub calls-in(%x, Int $from, $to) {
        my $facts = %streams{stem(%x<block>, %x<exec>) ~ '.stream.jsonl'} // return ();
        $facts<calls>.grep({ .<i> >= $from && (!$to.defined || .<i> < $to) }).map(-> %c {
            my $rel = relative-to(%c<path>, @roots) // next;
            my ($direct, $top) = who($facts, %c<agent>);
            %( path => $rel, :$direct, :$top )
        }).List
    }
    my sub joined(@types) { @types ?? @types.unique.join(', ') !! Str }
    my sub performer(%x, $stage) {
        $stage eq %x<block> && %x<performer> ?? %x<performer> !! performer-of(%graph, $stage, %parameters)
    }
    # Step 4 and 5: the `by` entries of one execution or turn.
    my sub credit(%x, @files, @calls, $turn) {
        for @files -> $path {
            my @mine = @calls.grep(*<path> eq $path);
            if $main && $turn.defined {
                %by{$path}.push: entry('turn', %x, $turn, Str, joined(@mine.grep(*<direct> ne '').map(*<direct>)));
                next;
            }
            if $conducted && %x<block> eq CONDUCTOR {
                unless @mine { %by{$path}.push: entry('command', %x, $turn, Str, Str); next }
                for @mine.map({ %stages{.<top>} // '' }).unique -> $s {
                    my @in = @mine.grep({ (%stages{.<top>} // '') eq $s });
                    if $s eq '' {
                        my @subs = @in.grep(*<direct> ne '').map(*<direct>);
                        %by{$path}.push: @subs ?? entry('subagent', %x, $turn, Str, joined(@subs))
                                                !! entry('stage', %x, $turn, Str, Str);
                        next;
                    }
                    my $own = stage-agent-name($s);
                    if @in.first(*<direct> eq $own) {
                        %by{$path}.push: entry('stage', %x, $turn, $s, performer-of(%graph, $s, %parameters));
                    }
                    else {
                        %by{$path}.push: entry('subagent', %x, $turn, $s, joined(@in.map(*<direct>).grep(* ne $own)));
                    }
                }
                next;
            }
            my $stage = %x<block>;
            if @mine.first(*<direct> eq '') {
                %by{$path}.push: entry('stage', %x, $turn, $stage, performer(%x, $stage));
            }
            elsif @mine {
                %by{$path}.push: entry('subagent', %x, $turn, $stage, joined(@mine.map(*<direct>)));
            }
            else {
                %by{$path}.push: entry('command', %x, $turn, $stage, Str);
            }
        }
    }
    for @execs -> %x {
        my $s = stem(%x<block>, %x<exec>);
        my @turns = %x<turns>.list;
        # A stage (not a chat): its first block-finished's files.
        if !%x<chat> && %x<finished> {
            my %f = %x<finished>;
            my @files = %x<where> eq $key ?? (%f<files> // []).list
                     !! ((%f<project_files> // {}){$key} // %diffs{"$s.$key.diff"} // []).list;
            my $to = @turns ?? @turns[0]<from> !! Any;
            credit(%x, @files, calls-in(%x, 0, $to), Any);
        }
        # Each turn: its diff's paths, its stream lines.
        for @turns.kv -> $n, %t {
            # As a stage: the turn's own diff is of the tree it works in.
            my $name = %x<where> eq $key ?? "$s.turn-{%t<turn>}.diff" !! "$s.turn-{%t<turn>}.$key.diff";
            my $files = %diffs{$name} // next;
            credit(%x, $files.list, calls-in(%x, %t<from>, @turns[$n + 1] ?? @turns[$n + 1]<from> !! Any), %t<turn>);
        }
    }
    # `after`: changed in the worktree after its end commit.
    %by{$_}.push: entry('after', {}, Any, Any, Any) for @after;
    # `working`: a block works in this tree; its calls so far, and the
    # changed files no diff names yet.
    my $busy;
    for @working -> %w {
        my %x = %w;
        my $stage = $main && %w<turn>.defined ?? Str
                 !! $conducted && %w<block> eq CONDUCTOR ?? Str !! %w<block>;
        my @calls = calls-in(%x, %w<from> // 0, Any);
        for @calls.map(*<path>).unique -> $path {
            my @subs = @calls.grep({ .<path> eq $path && .<direct> ne '' }).map(*<direct>);
            %by{$path}.push: entry('working', %x, %w<turn>, $stage, joined(@subs));
        }
        $busy //= %( :%x, :$stage, turn => %w<turn> );
    }
    # A changed file no entry explains. The main folder: an uncommitted
    # change no turn's diff names is not this run's (`uncommitted`), a
    # working turn's included until its diff names it. A worktree: a block
    # works (`working`), else a failed execution's leftovers (`unknown`).
    for %now.keys.sort -> $path {
        next if %by{$path};
        %by{$path}.push: $main ?? entry('uncommitted', {}, Any, Any, Any)
                      !! $busy ?? entry('working', $busy<x>, $busy<turn>, $busy<stage>, Str)
                               !! entry('unknown', {}, Any, Any, Any);
    }
    (%by.keys ∪ %now.keys).keys.sort.map(-> $path {
        %( :$path, now => %now{$path} // Any, by => (%by{$path} // []).Array )
    }).List
}

# --- Reading a run's files for E94 (memoised per file by size and modified time) ----------------

#| How many files the memo keeps; the least recently used goes first.
constant MEMO-CAP = 200;
my %MEMO;
my $MEMO-USE = 0;
my $MEMO-LOCK = Lock.new;

#| `parse` of the file `f`, read again only when its size or modified time
#| changed. At most MEMO-CAP files are kept; the least recently used is dropped.
sub memo(IO::Path $f, &parse) is export(:memo) {
    my $key = $f.absolute;
    my ($size, $mtime) = $f.s, $f.modified.Num;
    with $MEMO-LOCK.protect({ with %MEMO{$key} { .<use> = ++$MEMO-USE }; %MEMO{$key} }) -> %m {
        return %m<value> if %m<size> == $size && %m<mtime> == $mtime;
    }
    my $value = parse($f);
    $MEMO-LOCK.protect({
        %MEMO{$key} = %( :$size, :$mtime, :$value, use => ++$MEMO-USE );
        %MEMO{%MEMO.min(*.value<use>).key}:delete while %MEMO.elems > MEMO-CAP;
    });
    $value
}

#| How many files the memo holds now (for tests).
sub memo-count(--> Int) is export(:memo) { $MEMO-LOCK.protect({ %MEMO.elems }) }

#| The diff and stream files of run folder `dir`: `(diffs, streams)` as
#| changed-by takes them.
sub run-files(IO::Path $dir --> List) is export {
    my (%diffs, %streams);
    my $blocks = $dir.add('blocks');
    if $blocks.d {
        for $blocks.dir -> $f {
            my $name = $f.basename;
            if $name.ends-with('.diff') && $f.f {
                %diffs{$name} = memo($f, { diff-paths(.slurp(:enc<utf8-c8>)) });
            }
            elsif $name.ends-with('.stream.jsonl') && $f.f {
                %streams{$name} = memo($f, { stream-facts(.lines(:enc<utf8-c8>)) });
            }
        }
    }
    (%diffs, %streams)
}
