#| Frameworks (ADR-013, api.md §12): what of the user's own setup a run's
#| Claude processes see. A framework is a folder with a `framework.json`;
#| the shipped ones are in resources/frameworks/, the user's in
#| ~/.tako/frameworks/ (the user's win on the same name). Read from the files on
#| every call; nothing is cached. `legacy` is built in and never listed.
unit module Tako::Framework;

use JSON::Fast;

#| The shipped frameworks, in the order E24 lists them first.
our @SHIPPED is export = <default pipelines full>;

#| The template names Tako ships (a framework with `templates: shipped`
#| offers only these names).
our @SHIPPED-TEMPLATES is export = <solo quick bugfix feature spec analysis>;

#| The values `templates` may take.
our @TEMPLATE-CHOICES is export = <all shipped none-but-solo>;

#| What a run without `framework` in `run-started` runs as (api.md §12.3).
our %LEGACY is export = name => 'legacy', prompt_source => Nil, prompt_file => Nil, hash => Nil,
                        user_claude_md => True, user_skills => True, auto_memory => True;

#| Every framework as E24 lists it: `default`, `pipelines`, `full`, then
#| the others by name. Each: name, source (shipped | home), prompt (the
#| resolved absolute path or Nil), the three bools, templates, problem.
sub list-frameworks(IO() :$home! --> List) is export {
    my %found;
    for @SHIPPED -> $name {
        %found{$name} = read-framework($name, shipped-dir($name), 'shipped', :$home);
    }
    my $mine = $home.add('.tako/frameworks');
    if $mine.d {
        for (try $mine.dir.grep(*.d).eager) // () -> $dir {
            %found{$dir.basename} = read-framework($dir.basename, $dir, 'home', :$home);
        }
    }
    my @rest = %found.keys.grep(* ∉ @SHIPPED).sort;
    (|@SHIPPED, |@rest).grep({ %found{$_}:exists }).map({ %found{$_} }).List
}

#| One framework by name, or Nil when there is none (`legacy` included,
#| unless a folder of that name exists: then it has a problem).
sub find-framework(Str $name, IO() :$home! --> Hash) is export {
    list-frameworks(:$home).first(*<name> eq $name) // Nil
}

#| Why the framework NAME cannot be chosen (E11, E4, E23), or Nil.
sub framework-refusal(Str $name, IO() :$home! --> Str) is export {
    my %f = find-framework($name, :$home) // return "There is no framework \"$name\".";
    with %f<problem> { return "Framework $name cannot be used: $_" }
    Nil
}

#| Whether framework `%f` offers the template NAME (E15, E11).
sub offers-template(%f, Str $name --> Bool) is export {
    given %f<templates> // 'all' {
        when 'shipped'       { $name ∈ @SHIPPED-TEMPLATES }
        when 'none-but-solo' { $name eq 'solo' }
        default              { True }
    }
}

#| Where a shipped framework's folder is: the installed resource, else
#| the source tree (with -Ilib there is no %?RESOURCES).
sub shipped-dir(Str $name --> IO::Path) {
    my $installed = (try %?RESOURCES{"frameworks/$name/framework.json"}.IO);
    $installed && $installed.e
        ?? $installed.parent
        !! $?FILE.IO.parent.parent.parent.add("resources/frameworks/$name")
}

#| Reads one framework folder. `problem` names the first thing that makes
#| it unusable now.
sub read-framework(Str $name, IO::Path $dir, Str $source, IO::Path :$home! --> Hash) {
    my %f = :$name, :$source, prompt => Nil, user_claude_md => Nil, user_skills => Nil,
            auto_memory => Nil, templates => Nil, problem => Nil;
    my @problems;
    @problems.push: "The name \"$name\" may only hold lower-case letters, digits and -."
        unless $name ~~ /^ <[a..z0..9-]>+ $/;
    @problems.push: "The name \"legacy\" is reserved for runs from before frameworks."
        if $name eq 'legacy';
    my $file = $source eq 'shipped' && (try %?RESOURCES{"frameworks/$name/framework.json"}.IO.e)
        ?? %?RESOURCES{"frameworks/$name/framework.json"}.IO
        !! $dir.add('framework.json');
    my $j = $file.f ?? (try from-json($file.slurp)) !! Nil;
    if !$file.f {
        @problems.push: "{$file.absolute} is missing.";
    }
    elsif $j !~~ Associative {
        @problems.push: "{$file.absolute} is not a JSON object.";
    }
    else {
        for <user_claude_md user_skills auto_memory> -> $k {
            if $j{$k}:!exists      { @problems.push: "framework.json has no \"$k\"." }
            elsif $j{$k} !~~ Bool  { @problems.push: "\"$k\" in framework.json must be true or false." }
            else                   { %f{$k} = $j{$k} }
        }
        if $j<templates>:!exists { @problems.push: 'framework.json has no "templates".' }
        elsif $j<templates> ~~ Str && $j<templates> ∈ @TEMPLATE-CHOICES { %f<templates> = $j<templates> }
        else {
            @problems.push: "\"templates\" in framework.json must be "
                          ~ @TEMPLATE-CHOICES.map({ "\"$_\"" }).join(', ') ~ '.';
        }
        if $j<prompt>:!exists { @problems.push: 'framework.json has no "prompt".' }
        elsif !$j<prompt>.defined { }
        elsif $j<prompt> ~~ Str && $j<prompt>.chars && !$j<prompt>.contains("\0") {
            my $path = resolve-path($j<prompt>, base => $dir, :$home);
            %f<prompt> = $path.absolute;
            if !$path.e    { @problems.push: "The prompt file {$path.absolute} is missing." }
            elsif !$path.f { @problems.push: "The prompt file {$path.absolute} is not a file." }
        }
        else { @problems.push: '"prompt" in framework.json must be a path or null.' }
    }
    %f<problem> = @problems.head;
    %f
}

#| A `prompt` path: `~` or `~/…` from the home folder, an absolute path as
#| it is, anything else relative to the framework's folder.
sub resolve-path(Str $p, IO::Path :$base!, IO::Path :$home! --> IO::Path) is export {
    return $home if $p eq '~';
    return $home.add($p.substr(2)) if $p.starts-with('~/') || $p.starts-with('~\\');
    $p.IO.is-absolute ?? $p.IO !! $base.add($p)
}

#| Freezes framework `%f` (as listed) into run folder `dir` (api.md §12.3):
#| the prompt's text copied to `framework.md`, then the object `run-started`
#| carries. Dies with the reason when the prompt cannot be copied.
sub freeze-framework(%f, IO::Path $dir --> Hash) is export {
    my %out = name => %f<name>, prompt_source => Nil, prompt_file => Nil, hash => Nil,
              user_claude_md => so %f<user_claude_md>, user_skills => so %f<user_skills>,
              auto_memory => so %f<auto_memory>;
    with %f<prompt> -> $source {
        my $bytes = (try $source.IO.slurp(:bin))
            // die "Framework {%f<name>} cannot be used: The prompt file $source cannot be read"
                 ~ ($! ?? ": {$!.message}" !! '.');
        my $file = $dir.add('framework.md');
        $file.spurt($bytes);
        %out<prompt_source> = $source;
        %out<prompt_file>   = 'framework.md';
        %out<hash>          = 'sha256:' ~ sha256-hex($bytes);
    }
    %out
}

#| The flags one Claude process of a run gets from the run's frozen
#| framework (runner.md §7): `prompt-file` (absolute, or Nil), `settings`
#| (the keys merged into the one `--settings` JSON) and `skills` (whether
#| Tako's user plugin loads). `framework` is `run-started`'s object; Nil
#| or absent means `legacy`.
sub framework-flags($framework, IO::Path :$run-dir!, IO::Path :$home! --> Hash) is export {
    my %f = $framework ~~ Associative ?? $framework !! %LEGACY;
    my %settings;
    # Both the path under HOME and, when a link lies on the way (a dotfiles
    # ~/.claude, a linked home), the real one: Claude Code may meet either.
    %settings<claudeMdExcludes> = [($home.add('.claude/CLAUDE.md').absolute,
                                    $home.add('.claude/CLAUDE.md').resolve.absolute).unique]
        unless %f<user_claude_md>;
    %settings<autoMemoryEnabled> = False unless %f<auto_memory>;
    %( prompt-file => (%f<prompt_file> ?? $run-dir.add(%f<prompt_file>).absolute !! Nil),
       :%settings, skills => so %f<user_skills> )
}

# --- SHA-256 (FIPS 180-4), for the `hash` of framework.md ----------------------

my constant @K = (
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2);

sub rotr(int $x, int $n --> int) { (($x +> $n) +| ($x +< (32 - $n))) +& 0xFFFFFFFF }

#| The SHA-256 of `data` as 64 lower-case hex digits. Pure Raku: no module
#| and no shell tool that differs between Linux, macOS and Windows.
sub sha256-hex(Blob $data --> Str) is export {
    my @h = 0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
            0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19;
    my $len = $data.elems;
    my $m = Buf.new($data);
    $m.push(0x80);
    $m.push(0) while $m.elems % 64 != 56;
    my $bits = $len * 8;
    $m.push(($bits +> $_) +& 0xFF) for 56, 48 ... 0;
    my int @w = 0 xx 64;
    loop (my int $o = 0; $o < $m.elems; $o += 64) {
        loop (my int $i = 0; $i < 16; $i++) {
            my int $p = $o + 4 * $i;
            @w[$i] = ($m[$p] +< 24) +| ($m[$p + 1] +< 16) +| ($m[$p + 2] +< 8) +| $m[$p + 3];
        }
        loop ($i = 16; $i < 64; $i++) {
            my int $a = @w[$i - 15];
            my int $b = @w[$i - 2];
            my int $s0 = rotr($a, 7) +^ rotr($a, 18) +^ ($a +> 3);
            my int $s1 = rotr($b, 17) +^ rotr($b, 19) +^ ($b +> 10);
            @w[$i] = (@w[$i - 16] + $s0 + @w[$i - 7] + $s1) +& 0xFFFFFFFF;
        }
        my int ($a, $b, $c, $d, $e, $f, $g, $hh) = @h;
        loop ($i = 0; $i < 64; $i++) {
            my int $S1 = rotr($e, 6) +^ rotr($e, 11) +^ rotr($e, 25);
            my int $ch = ($e +& $f) +^ ((+^$e +& 0xFFFFFFFF) +& $g);
            my int $t1 = ($hh + $S1 + $ch + @K[$i] + @w[$i]) +& 0xFFFFFFFF;
            my int $S0 = rotr($a, 2) +^ rotr($a, 13) +^ rotr($a, 22);
            my int $maj = ($a +& $b) +^ ($a +& $c) +^ ($b +& $c);
            my int $t2 = ($S0 + $maj) +& 0xFFFFFFFF;
            $hh = $g; $g = $f; $f = $e;
            $e = ($d + $t1) +& 0xFFFFFFFF;
            $d = $c; $c = $b; $b = $a;
            $a = ($t1 + $t2) +& 0xFFFFFFFF;
        }
        @h = ((@h Z+ ($a, $b, $c, $d, $e, $f, $g, $hh)).map(* +& 0xFFFFFFFF));
    }
    @h.map({ .fmt('%08x') }).join
}
