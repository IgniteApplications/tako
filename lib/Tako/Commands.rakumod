#| E65 (api.md §39.3): the Claude Code commands and skills a chat in a tree
#| can run, as Tako starts it (`--setting-sources project,local`, ADR-006).
#| Read-only, from the files on every call. Measured in runner.md V28: a
#| command in a subfolder is `<folder>:<file>`; `~/.claude/commands` does
#| not load; a skill with `user-invocable: false` is not offered; user
#| skills load through Tako's plugin as `tako-user:<name>` (V6).
unit module Tako::Commands;

use Tako::Snippets;   # inside

#| The rows of E65 for working tree `tree`; with `user-skills`, also the
#| skills of `home`'s `~/.claude/skills`. Sorted by name; the same name in
#| both scopes shows twice.
sub list-commands(IO::Path :$tree!, IO::Path :$home!, Bool :$user-skills --> List) is export {
    my @rows;
    my $commands = $tree.add('.claude/commands');
    for md-under($commands).grep({ inside($_, $tree) }) -> $file {
        my $rel = $file.relative($commands).subst(/ '.md' $ /, '');
        my %f = front-matter((try $file.slurp) // next);
        @rows.push: row('/' ~ $rel.split(/<[\/\\]>/).join(':'), 'command', 'project', %f);
    }
    @rows.append: skills($tree.add('.claude/skills'), 'project', '/', root => $tree);
    @rows.append: skills($home.add('.claude/skills'), 'mine', '/tako-user:') if $user-skills;
    @rows.sort({ .<name>, .<scope> eq 'project' ?? 0 !! 1 }).List
}

#| `root`: a SKILL.md that resolves outside it is left out (a committed
#| link); none for `~/.claude/skills`, whose links are the human's own.
sub skills(IO::Path $dir, Str $scope, Str $prefix, IO::Path :$root --> List) {
    return () unless $dir.d;
    my @rows;
    for ((try $dir.dir.eager) // ()).grep({ .d && !.basename.starts-with('.') }).sort(*.basename) -> $d {
        my $file = $d.add('SKILL.md');
        next unless $file.f && (!$root || inside($file, $root));
        my %f = front-matter((try $file.slurp) // next);
        next if (%f<user-invocable> // '').lc eq 'false';
        @rows.push: row($prefix ~ (%f<name> || $d.basename), 'skill', $scope, %f);
    }
    @rows.List
}

sub row(Str $name, Str $kind, Str $scope, %f --> Hash) {
    my $description = %f<description> || %f<body>.lines.map(*.trim).first(*.chars) // '';
    %( :$name, :$kind, :$scope, description => $description.substr(0, 120),
       hint => (%f<argument-hint> || Nil) )
}

#| The `.md` files under `dir`, at any depth, sorted; dot-names left out.
#| A linked folder is not entered: `loop -> .` would list every file once
#| per level, two such links 2^n times, `out -> /` the whole disk.
sub md-under(IO::Path $dir --> List) {
    return () unless $dir.d;
    my @out;
    for ((try $dir.dir.eager) // ()).grep(!*.basename.starts-with('.')).sort(*.basename) {
        if .d { @out.append: md-under($_) unless .l }
        elsif .f && .basename.ends-with('.md') { @out.push: $_ }
    }
    @out.List
}

#| The front matter's plain `key: value` lines (quotes dropped; a folded
#| `>` or `|` value joined from its indented lines) and the `body`.
sub front-matter(Str $text is copy --> Hash) is export {
    $text .= subst(/^ \x[FEFF]/, '');
    my @lines = $text.lines;
    return %( body => $text ) unless @lines && @lines[0].trim eq '---';
    my $end = (1 ..^ @lines).first({ @lines[$_].trim eq '---' }) // return %( body => $text );
    my %out = body => @lines[$end + 1 .. *].join("\n");
    my $i = 1;
    while $i < $end {
        my $line = @lines[$i++];
        next unless $line ~~ /^ (<[\w-]>+) ':' \h* (.*) $/;
        my ($key, $value) = ~$0, (~$1).trim;
        if $value eq any <\> | \>- |- \>+ |+> {
            my @more;
            @more.push: @lines[$i++].trim while $i < $end && @lines[$i] ~~ /^ \h+ \S/;
            $value = @more.join(' ');
        }
        %out{$key} = unquote($value);
    }
    %out
}

sub unquote(Str $s --> Str) {
    my $t = $s.trim;
    $t ~~ /^ (<["']>) .* $0 $/ && $t.chars > 1 ?? $t.substr(1, *-1) !! $t
}
