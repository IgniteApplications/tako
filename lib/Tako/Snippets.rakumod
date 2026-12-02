#| Text snippets (api.md §39.1, ADR-038): one `<name>.md` per snippet in
#| `~/.tako/snippets/` (`mine`) or `<project main folder>/.tako/snippets/`
#| (`project`). Read from the files on every call; nothing is cached and
#| nothing goes into a run's log. The caller holds the server lock around
#| every write and passes the folder: the API takes a scope and a name,
#| never a path.
unit module Tako::Snippets;

use Tako::Framework;   # sha256-hex

#| At most this many bytes per snippet file, title included (§39.1).
our constant MAX-SNIPPET is export = 65_536;

#| The one file-name rule of the API (api.md §39.1; E18's attachments too):
#| letters, digits, `.`, `_`, `-`, not starting with a dot.
sub plain-file-name($name --> Bool) is export {
    so $name ~~ Str && $name ~~ /^ <[a..zA..Z0..9._-]>+ $/ && !$name.starts-with('.')
}

my constant BAD-NAME = 'File names take letters, digits, . _ - only.';

#| Whether `path`, links followed, lies inside folder `root`. A link
#| committed to a project must not make Tako read outside it (§39.1, §39.3).
sub inside(IO::Path $path, IO::Path $root --> Bool) is export {
    my $r = $root.resolve.absolute;
    my $p = $path.resolve.absolute;
    so $p.starts-with($r) && $p.substr($r.chars, 1) eq '/' | '\\'
}

#| The snippet folder of `scope` (`mine` or `project`): under `home`, or
#| under `main`, the project's main folder (never a run's worktree).
sub snippets-dir(Str $scope, IO::Path :$home!, IO::Path :$main --> IO::Path) is export {
    $scope eq 'mine' ?? $home.add('.tako/snippets') !! $main.add('.tako/snippets')
}

#| The name a title makes (§39.1): NFKD, marks dropped, lower-case, each run
#| of other characters `-`, `-` and `.` trimmed at the ends, at most 60.
#| '' when nothing is left.
sub name-from-title(Str $title --> Str) is export {
    my $plain = Uni.new($title.NFKD.list.grep({ uniprop($_) ne any <Mn Mc Me> })).Str.lc;
    my $name = $plain.subst(/<-[a..z0..9._]>+/, '-', :g);
    my &trim = { .subst(/^ <[.-]>+ /, '').subst(/ <[.-]>+ $/, '') };
    trim(trim($name).substr(0, 60))
}

#| Title and text of a snippet file's text (§39.1): the first line is the
#| title (a leading `# ` dropped); the text is the rest, leading blank lines
#| and trailing newlines dropped. A one-line file is title and text at once.
sub parse-snippet(Str $content is copy --> Hash) is export {
    $content .= subst(/^ \x[FEFF]/, '');
    $content .= subst("\r\n", "\n", :g);
    my ($first, $rest) = $content.split("\n", 2);
    my $title = $first.subst(/^ '# '/, '').trim;
    my $text = ($rest // '').subst(/^ [\h* \n]+/, '').subst(/\n+ $/, '');
    $text = $title unless $rest.defined && $text.chars;
    %( :$title, :$text )
}

#| The bytes Tako writes for a snippet: `# <title>`, a blank line, the text,
#| a newline.
sub snippet-bytes(Str $title, Str $text --> Blob) is export {
    "# $title\n\n{$text.subst("\r\n", "\n", :g).subst(/\n+ $/, '')}\n".encode('utf8')
}

#| Why a title or text cannot be written, or Nil.
sub title-problem($title --> Str) is export {
    return 'title must be text, like {"title": "Feedback flow"}.' unless $title ~~ Str && $title.trim.chars;
    return 'title must be one line.' if $title.contains("\n") || $title.contains("\r");
    Nil
}
sub text-problem($text --> Str) is export {
    $text ~~ Str && $text.trim.chars ?? Nil !! 'text must be text, like {"text": "Check the tests."}.'
}

#| One file as a snippet, or `{why}` when it is skipped (§39.1).
sub read-snippet(IO::Path $file, Str $scope --> Hash) {
    my $name = $file.basename.subst(/ '.md' $ /, '');
    return %( why => BAD-NAME ) unless plain-file-name($name);
    # project: <main>/.tako/snippets/<file>; mine is the human's own folder.
    return %( why => 'A link to outside the project.' )
        if $scope eq 'project' && !inside($file, $file.parent.parent.parent);
    return %( why => 'Over 64 KB.' ) if $file.s > MAX-SNIPPET;
    my $bytes = (try $file.slurp(:bin)) // return %( why => 'Cannot be read.' );
    return %( why => 'Over 64 KB.' ) if $bytes.elems > MAX-SNIPPET;
    my $content = (try $bytes.decode('utf8')) // return %( why => 'Not UTF-8 text.' );
    my %p = parse-snippet($content);
    %p<title> = $name unless %p<title>.chars;
    %( :$scope, :$name, |%p, version => 'sha256:' ~ sha256-hex($bytes) )
}

#| The `.md` files of a folder, sorted; dot-files, other extensions and
#| folders left out.
sub md-files(IO::Path $dir --> List) {
    return () unless $dir.d;
    ((try $dir.dir.eager) // ()).grep({ .basename.ends-with('.md') && !.basename.starts-with('.') && .f })
                                .sort(*.basename).List
}

#| The snippets of one folder and the files skipped there (§39.1). A second
#| file whose name differs only in case (a case-sensitive disk) is skipped.
sub folder-snippets(IO::Path $dir, Str $scope --> Hash) is export {
    my (@snippets, @skipped, %seen);
    for md-files($dir) -> $file {
        my %s = read-snippet($file, $scope);
        if %s<why> { @skipped.push: %( :$scope, file => $file.basename, why => %s<why> ); next }
        if %seen{%s<name>.fc}++ {
            @skipped.push: %( :$scope, file => $file.basename, why => 'Another snippet has this name in other case.' );
            next;
        }
        @snippets.push: %s;
    }
    %( :@snippets, :@skipped )
}

#| The file of snippet `name` in `dir`, compared without case, or Nil.
sub snippet-file(IO::Path $dir, Str $name --> IO::Path) is export {
    return Nil unless plain-file-name($name);
    md-files($dir).first({ .basename.subst(/ '.md' $ /, '').fc eq $name.fc }) // Nil
}

#| Snippet `name` of `dir` read fresh: the snippet, `{why}` when the file is
#| skipped, or Nil when there is none.
sub find-snippet(IO::Path $dir, Str $scope, Str $name --> Hash) is export {
    my $file = snippet-file($dir, $name) // return Nil;
    read-snippet($file, $scope)
}

#| E59's order and search (§39.2). No `q`: by title, case-free, `project`
#| first on a tie. With `q`: every word in the title or the text; title
#| starts with `q` first, then the title has every word, then text only.
sub search-snippets(@snippets, $q --> List) is export {
    my $query = ($q // '').trim.fc;
    my @words = $query.words;
    my &tie = { .<title>.fc, (.<scope> eq 'project' ?? 0 !! 1), .<name> };
    return @snippets.sort({ tie($_) }).List unless @words;
    @snippets.grep({ my $t = .<title>.fc; my $x = .<text>.fc; so @words.map({ $t.contains($_) || $x.contains($_) }).all })
             .map({ %( |$_, _rank => rank-of($_, $query, @words) ) })
             .sort({ .<_rank>, |tie($_) })
             .map({ .grep(*.key ne '_rank').Hash })
             .List
}

sub rank-of(%s, Str $query, @words --> Int) {
    my $t = %s<title>.fc;
    return 0 if $t.starts-with($query);
    return 1 if so @words.map({ $t.contains($_) }).all;
    2
}

#| Writes `bytes` to `file` through a temporary file in the same folder and
#| a rename (`rename` replaces the file). Makes the folder when missing.
sub write-snippet(IO::Path $file, Blob $bytes --> Nil) is export {
    $file.parent.mkdir;
    my $tmp = $file.parent.add(".{$file.basename}.{$*PID}-{(^1_000_000).pick}.tmp");
    $tmp.spurt($bytes);
    $tmp.rename($file);
    CATCH { default { try $tmp.unlink if $tmp && $tmp.e; .rethrow } }
}
