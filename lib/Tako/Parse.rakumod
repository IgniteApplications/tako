#| The public way in: read a .tako file (or text) into its declarations.
#| A syntax error comes back as a Problem with file, line and plain words,
#| never as an exception. A file that parses then goes through the checks
#| C1-C12 (Tako::Check); their problems land in the same list.
#|
#| :%known   agents and skills known outside the file, name => verdict values;
#|           by default read from disk by known-contracts (below).
#| :%projects the project handles the file may name (`shop-web/qa`, syntax.md
#|           §10), handle => path; by default those known-contracts was given.
#| :@library declarations from other files (templates) that `start` and `use`
#|           may name; a pipeline in this file wins over one of the same name.
#| :@skip    blocks switched off besides the `skip` of a start in the file;
#|           their own references, test and performer are not checked.
unit module Tako::Parse;

use Tako::Grammar;
use Tako::Actions;
use Tako::Graph;
use Tako::Check;

#| Remembers how far the parse got: the end of the furthest whitespace
#| reached, which is where the next part failed to match.
my grammar Tracking is Tako::Grammar {
    method ws() {
        my $m = callsame;
        $*TAKO-FURTHEST = $m.pos if $m && $m.pos > $*TAKO-FURTHEST;
        $m
    }
}

#| What known-contracts returns besides the contracts.
role Known { has $.problems }
role KnownProjects { has $.projects }
role KnownProjectProblems { has $.project-problems }

# --- Known agents and skills ----------------------------------------------------

#| Agents and skills known outside the parsed file, as name => verdict values
#| (skills keep their slash). From lowest to highest precedence:
#| `.claude/agents/NAME.md` and `.claude/skills/NAME/` in ~ and in the
#| repository (known, no verdicts), Tako's own contracts for the built-in
#| skills (resources/agents.tako), `~/.tako/agents.tako`, then the
#| repository's `.tako/agents.tako`. The one place that looks at the disk;
#| tests pass their own list to parse-text, or their own folders here.
#| A contracts file that exists but cannot be read or does not parse is not
#| skipped quietly: its problems come back in `.problems` of the result,
#| and parse-text adds them to its own. Pass the result on directly or bind
#| it (`:=`); assigning it to a new `%` variable copies the hash without them.
#|
#| :%projects (syntax.md §10, api.md §19.9) maps each project handle a file
#| may name to that project's path (the home's own handle included, if it
#| has one); a folder name several projects share maps to a list of
#| handle => path (Tako::Projects::handle-paths builds it from E13). Each
#| project's agents are added as `handle/name`, read as the repository's
#| are: its `.claude/agents/` and ~'s, then Tako's, ~'s and its own
#| `.tako/agents.tako`. Skills take no project. The map comes back in
#| `.projects`; the problems of another project's broken `.tako/agents.tako`
#| in `.project-problems` (handle => problems): parse-text reports them only
#| for a file that names that project.
sub known-contracts(IO() :$repo = $*CWD, :$home = $*HOME, :$defaults = default-contracts(), :%projects --> Hash) is export {
    my %known;
    my @problems;
    my %read;    # contracts file => its parse, read once for all projects
    my sub read($file) { %read{$file.IO.Str} //= parse-file($file.IO.Str, known => %()) }
    my @homes = $home.defined ?? $home.IO !! ();    # no HOME (a service, some CI): only the repository
    for contract-files(:$repo, :$home, :$defaults) -> $file {
        my $read = read($file);
        @problems.append: $read.problems.grep(*.check eq 'parse');
        %known{.name} = .verdicts.List for |$read.agents, |$read.skills;
    }
    for |@homes, $repo -> $dir {
        %known{$_} //= () for agent-files($dir);
        with $dir.add('.claude/skills') { %known{'/' ~ .basename} //= () for (try .dir.grep(*.d).eager) // () }
    }
    my %project-problems;
    for %projects.grep({ .value ~~ Str }) -> (:key($handle), :value($path)) {
        my $own = $path.IO.add('.tako/agents.tako');
        if $own.e && $own.Str ne $repo.add('.tako/agents.tako').Str {
            my @p = read($own).problems.grep(*.check eq 'parse');
            %project-problems{$handle} = @p.List if @p;
        }
        my %agents;
        %agents{.name} = .verdicts.List for contract-files(repo => $path, :$home, :$defaults).map({ |read($_).agents });
        %agents{$_} //= () for |@homes.map({ |agent-files($_) }), |agent-files($path.IO);
        %known{"$handle/{.key}"} = .value for %agents;
    }
    %known does Known($(@problems.List));
    %known does KnownProjects($(%projects));
    %known does KnownProjectProblems($(%project-problems));
    %known
}

#| The agent names of a folder's `.claude/agents/*.md`. A folder that is
#| missing, not a folder or not readable lists none.
sub agent-files(IO::Path $dir --> List) {
    ((try $dir.add('.claude/agents').dir(test => *.ends-with('.md')).eager) // ()).map(*.basename.subst(/ '.md' $ /, '')).List
}

#| The contracts files that exist, from lowest to highest precedence:
#| Tako's own, `~/.tako/agents.tako`, the repository's `.tako/agents.tako`.
sub contract-files(IO() :$repo = $*CWD, :$home = $*HOME, :$defaults = default-contracts() --> List) is export {
    my @homes = $home.defined ?? $home.IO !! ();
    (($defaults // Empty), |@homes.map(*.add('.tako/agents.tako')), $repo.add('.tako/agents.tako'))
        .grep({ .defined && .IO.e }).List
}

#| Tako's own contracts file, as installed, or from the source tree when
#| run with -Ilib (no distribution, so no %?RESOURCES).
sub default-contracts() {
    with %?RESOURCES<agents.tako> { return .IO if .IO.e }
    my $source = $?FILE.IO.parent.parent.parent.add('resources/agents.tako');
    $source.e ?? $source !! Nil
}

#| A file that cannot be read (missing, a directory, not UTF-8) is a
#| problem without a line, like a syntax error.
sub parse-file(Str() $path, *%options --> Tako::Graph::Parsed) is export {
    my $text = try $path.IO.slurp;
    return Tako::Graph::Parsed.new(file => $path, problems => Tako::Graph::Problem.new(
        file => $path, message => "cannot read the file: {$!.message}")) without $text;
    parse-text($text, file => $path, |%options)
}

sub parse-text(Str $text, Str :$file, :%known = known-contracts(), :%projects = known-projects(%known), :@library, :@skip
        --> Tako::Graph::Parsed) is export {
    my $source = $text.subst("\r\n", "\n", :g);
    my $*TAKO-FURTHEST = 0;
    with Tracking.parse($source, actions => Tako::Actions.new(:$file)) {
        my @declarations = .made;
        # The first pipeline of a name wins (a second one is a C11 problem), then templates.
        my %pipelines;
        %pipelines{.name} //= $_ for |@declarations.grep(Tako::Graph::Pipeline), |@library.grep(Tako::Graph::Pipeline);
        my %contracts = %known;
        %contracts{.name} = .verdicts.List for (|@library, |@declarations).grep(Tako::Graph::Agent | Tako::Graph::Skill);
        @declarations    = @declarations.map({
            $_ ~~ Tako::Graph::Pipeline ?? .clone(blocks => expanded(.blocks, %pipelines, (.name,))) !! $_
        });
        my @problems = |known-problems(%known), |named-project-problems(%known, @declarations),
                       |check(@declarations, :%pipelines, :%contracts, :%projects, :$file, :@skip);
        return Tako::Graph::Parsed.new(:$file, :@declarations, :@problems);
    }
    Tako::Graph::Parsed.new(:$file, problems => (|known-problems(%known), syntax-problem($source, $*TAKO-FURTHEST, $file)));
}

#| performer => { task, verdicts } as the runner needs it (`--json-schema`):
#| the known contracts, the parsed file's agents and skills, and for each
#| agent that declares no verdicts the values $pipeline tests on it
#| (inferred-verdicts in Tako::Check, ADR-010). bin/tako and the server
#| both build their contracts here.
sub run-contracts(%known, Tako::Graph::Parsed $parsed, $pipeline, :$start, :@library --> Hash) is export {
    my %contracts = %known.map({ .key => %( verdicts => .value.Array ) });
    %contracts{.name} = %( task => .task, verdicts => .verdicts.Array ) for |$parsed.agents, |$parsed.skills;
    with $pipeline -> $p {
        my %pipelines;
        %pipelines{.name} //= $_ for |$parsed.pipelines, |@library;
        my %verdicts = %contracts.map({ .key => .value<verdicts>.List });
        my %given = $start.defined ?? given-agents($start) !! %();
        %contracts{.key}<verdicts> = .value.Array for inferred-verdicts($p, %verdicts, :%pipelines, :%given);
    }
    %contracts
}

#| The problems of the contracts files known-contracts read, if any.
sub known-problems(%known) { %known.^can('problems') ?? |%known.problems !! () }

#| The problems of the broken contracts files of the projects the
#| declarations name (a prefixed performer, default or start value).
sub named-project-problems(%known, @declarations) {
    return () unless %known.^can('project-problems') && %known.project-problems;
    my %bad = %known.project-problems;
    my %named;
    my sub handle-of($agent) { $agent ~~ Str:D && !$agent.starts-with('/') && $agent.contains('/') ?? $agent.split('/', 2)[0] !! Nil }
    my sub walk(@blocks) {
        for @blocks -> $b {
            if $b ~~ Tako::Graph::Stage { %named{$_}++ with $b.performer.project }
            walk($b.children) if $b.^can('children');
        }
    }
    for @declarations {
        when Tako::Graph::Pipeline { walk(.blocks); %named{$_}++ with handle-of(.default) for .parameters }
        when Tako::Graph::Start    { %named{$_}++ with handle-of(.value) for .values }
    }
    %named.keys.sort.map({ |(%bad{$_} // ()) })
}

#| The project handles known-contracts was given (handle => path), if any.
sub known-projects(%known --> Hash) { %known.^can('projects') ?? %known.projects.Hash !! %() }

sub syntax-problem(Str $source, Int $pos, $file --> Tako::Graph::Problem) {
    my $rest = $source.substr($pos);
    # A text that does not end: point at its bad backslash, or at its opening quote.
    if $rest.starts-with('"') {
        my $end = $rest.match(/^ '"' [ '\\' <["\\n]> | <-["\\]> ]* /).to;
        if $end == $rest.chars {
            my $line = line-at($source, $pos);
            return Tako::Graph::Problem.new(:$file, :$line, message => "line $line: this text has no closing quote.");
        }
        if $rest.substr($end, 1) eq '\\' {
            my $line = line-at($source, $pos + $end);
            return Tako::Graph::Problem.new(:$file, :$line,
                message => "line $line: in text a backslash must be followed by \", \\ or n; write \\\\ for one backslash.");
        }
    }
    with diagnosis($source, $pos) -> (:key($line), :value($message)) {
        return Tako::Graph::Problem.new(:$file, :$line, message => "line $line: $message");
    }
    my $line = line-at($source, $pos);
    my $message = $rest.trim eq ''
        ?? "line $line: the file ends too early — a closing \"}\", \")\" or quote may be missing."
        !! "line $line: cannot read \"{ $rest.match(/\S+/).Str.substr(0, 30) }\" here — "
         ~ "check the spelling, that reserved words are not used as names, "
         ~ "and that the parts come in the order of docs/syntax.md.";
    Tako::Graph::Problem.new(:$file, :$line, :$message)
}

sub line-at(Str $source, Int $pos --> Int) { $source.substr(0, $pos).comb("\n").elems + 1 }

# --- Common mistakes, each in its own words -------------------------------------
#
# Each probe looks at the place where the parse stopped ($pos) and returns
# line => message, or Nil. Most confirm their guess by repairing the text and
# parsing again. None changes what the grammar accepts or rejects; they only
# choose the words of the message. When none fits, the generic message stays.

my token namish    { <[a..z0..9]> <[a..z0..9-]>* }
my token test-text { <&namish> \s+ 'is' \s+ [ 'not' \s+ ]? <&namish> }

#| Words a misspelling is compared with: the reserved words and the other fixed words.
my constant WORDS = <pipeline start agent skill stage run gate use loop parallel optional interactive
                     until max when is not skip conductor task verdict text tako session>;

sub diagnosis(Str $source, Int $pos) {
    unclosed-at-end($source, $pos) // one-test($source, $pos) // loop-limit($source, $pos)
        // run-inputs($source, $pos) // unclosed-paren($source, $pos) // reserved-word($source, $pos)
        // agent-slash($source, $pos) // name-form($source, $pos) // missing-comma($source, $pos)
        // misspelled-keyword($source, $pos)
}

#| How far a text parses: Inf when it parses, else where it stopped.
sub reach(Str $text) {
    my $*TAKO-FURTHEST = 0;
    Tracking.parse($text) ?? Inf !! $*TAKO-FURTHEST
}

#| Does putting $with in place of the $len characters at $at fix the mistake?
#| Yes when the text then parses, or stops on a later line than before.
sub repairs(Str $source, Int $pos, Int $at, Int $len, Str $with --> Bool) {
    my $text  = $source.substr(0, $at) ~ $with ~ $source.substr($at + $len);
    my $reach = reach($text);
    return True if $reach == Inf;
    my $shift = $source.substr($at, $len).comb("\n").elems - $with.comb("\n").elems;
    line-at($text, $reach) + $shift > line-at($source, $pos)
}

#| The word (letters, digits, `_` and `-`) that starts at $pos, or ''.
sub word-at(Str $source, Int $pos --> Str) {
    with $source.substr($pos).match(/^ <[A..Za..z0..9_-]>+ /) { return .Str }
    ''
}

#| The `{` and `(` of a text that are never closed, as matches; texts and
#| comments do not count.
sub open-brackets(Str $text) {
    my @open;
    for $text.match(/ '"' [ '\\' . | <-["\\]> ]* '"'? | '#' \N* | <[{}()]> /, :g) -> $m {
        given ~$m {
            when '{' | '(' { @open.push: $m }
            when '}'       { @open.pop if @open && @open.tail eq '{' }
            when ')'       { @open.pop if @open && @open.tail eq '(' }
        }
    }
    @open
}

#| The file ends inside a block: name the `{` that is never closed.
sub unclosed-at-end($source, $pos) {
    return Nil unless $source.substr($pos).trim eq '';
    my @open = open-brackets($source) or return Nil;
    my $closers = @open.reverse.map({ $_ eq '{' ?? '}' !! ')' }).join(' ');
    return Nil unless reach("$source\n$closers") == Inf;
    my $open = @open.tail;
    line-at($source, $open.from)
        => "this \"$open\" is never closed — the file ends too early; add a \"{ $open eq '{' ?? '}' !! ')' }\" where it should end."
}

#| `when a is b and c is d`: a condition is one test.
sub one-test($source, $pos) {
    my $word = word-at($source, $pos);
    return Nil unless $word eq 'and' | 'or';
    my $m = $source.substr(0, $pos).match(/ <!after <[a..z0..9-]>> $<kw>=['when' | 'until'] \s+ <&test-text> \s* $ /)
        or return Nil;
    line-at($source, $pos) => $m<kw> eq 'until'
        ?? "a condition takes one test, there is no \"$word\" — nest two loops instead, one per test."
        !! "a condition takes one test, there is no \"$word\" — keep the one test the block depends on."
}

#| `loop until a is b {` without `, max N`, or with `max` but no comma.
sub loop-limit($source, $pos) {
    my $m = $source.substr(0, $pos).match(/ <!after <[a..z0..9-]>> 'loop' \s+ 'until' \s+ $<test>=<&test-text> \s* $ /)
        or return Nil;
    my $test = $m<test>.Str.words.join(' ');
    return line-at($source, $pos) => "a loop needs a limit: add \", max 3\" after the test, as in \"loop until $test, max 3 \{\"."
        if $source.substr($pos, 1) eq '{';
    with $source.substr($pos).match(/^ 'max' \s+ $<n>=[\d+] /) {
        return line-at($source, $pos) => "a comma goes before \"max\": \"loop until $test, max $<n>\".";
    }
    Nil
}

#| `run name: "command" <- a`: a shell command is handed nothing.
sub run-inputs($source, $pos) {
    my $inputs = $source.substr($pos).match(/^ '<-' \s* [ <[a..z0..9.?-]>+ ]+ % [ \s* ',' \s* ] /) or return Nil;
    $source.substr(0, $pos).match(/ <!after <[a..z0..9-]>> 'run' \s+ <&namish> \s*
                                    [ ':' \s* [ '"' [ '\\' . | <-["\\]> ]* '"' | <&namish> ] \s* ]? $ /) or return Nil;
    return Nil unless repairs($source, $pos, $pos, $inputs.chars, '');
    line-at($source, $pos) => "\"run\" takes no inputs — remove \"{ $inputs.Str.words.join(' ') }\"."
}

#| `pipeline p(a: text {`: the parameter list is never closed.
sub unclosed-paren($source, $pos) {
    return Nil unless $source.substr($pos, 1) eq '{';
    my $open = open-brackets($source.substr(0, $pos)).tail;
    return Nil unless $open && $open eq '(';
    return Nil unless repairs($source, $pos, $source.substr(0, $pos).trim-trailing.chars, 0, ')');
    line-at($source, $open.from) => "this \"(\" is never closed — add \")\" after the parameters, before the \"\{\"."
}

#| `stage loop: x`: a reserved word where a name belongs.
sub reserved-word($source, $pos) {
    my $word = $source.substr($pos).match(/^ <[a..z]>+ <!before <[a..z0..9-]>> /) or return Nil;
    return Nil unless Tako::Grammar.parse(~$word, :rule<keyword>);
    return Nil unless repairs($source, $pos, $pos, $word.chars, $word ~ '-x');
    line-at($source, $pos) => "\"$word\" is a reserved word — pick another name."
}

#| `shop-web / qa`, `shop-web//qa`, `/review/x`: the slash of an agent of
#| another project (syntax.md §10) is one `/`, with no space around it, and
#| a skill takes no project.
sub agent-slash($source, $pos) {
    my $before = $source.substr(0, $pos);
    my $rest   = $source.substr($pos);
    with $before.match(/ <!after <[a..z0..9/-]>> $<p>=<&namish> $<gap>=[\h* '/'+ \h* | \h+] $ /) -> $m {
        if $rest.match(/^ $<more>=[\h* '/'+ \h*]? $<a>=<&namish> /) -> $n {
            my $gap = $m<gap> ~ ($n<more> // '');
            if $gap.contains('/') && $gap ne '/' {
                my $from = $pos - $m<gap>.chars;
                if repairs($source, $pos, $from, $gap.chars, '/') {
                    my $agent = "{$m<p>}/{$n<a>}";
                    return line-at($source, $pos) => ($gap.comb('/') > 1
                        ?? "\"{$m<p>}{$gap}{$n<a>}\" has one \"/\" too many — write \"$agent\"."
                        !! "write \"$agent\" without spaces around \"/\".");
                }
            }
        }
    }
    with $rest.match(/^ $<p>=<&namish> $<gap>=[\h* '/'+ \h*] $<a>=<&namish> /) -> $m {
        my $agent = "{$m<p>}/{$m<a>}";
        if $m<gap> ne '/' && repairs($source, $pos, $pos, $m.chars, $agent) {
            return line-at($source, $pos) => ($m<gap>.comb('/') > 1
                ?? "\"$m\" has one \"/\" too many — write \"$agent\"."
                !! "write \"$agent\" without spaces around \"/\".");
        }
    }
    if $rest.match(/^ '/' <&namish> /) && $before.match(/ <!after <[a..z0..9-]>> '/' $<skill>=<&namish> $ /) -> $m {
        return line-at($source, $pos) => "a skill takes no project — write \"/{$m<skill>}\" for the skill, "
            ~ "or \"project/agent\" for an agent of another project.";
    }
    Nil
}

#| `stage Approve_Spec: x`: capitals, underscores or stray hyphens in a name.
sub name-form($source, $pos) {
    my $head = $source.substr(0, $pos).match(/ <[A..Za..z0..9_]> <[A..Za..z0..9_-]>* $ /);
    my $from = $pos - ($head ?? $head.chars !! 0);
    my $word = word-at($source, $from);
    return Nil unless $word ~~ /<[A..Za..z]>/ && !Tako::Grammar.parse($word, :rule<name>);
    my $name = $word.lc.subst('_', '-', :g).subst(/ '-'+ /, '-', :g).subst(/^ '-' | '-' $/, '', :g);
    return Nil unless Tako::Grammar.parse($name, :rule<name>) && repairs($source, $pos, $from, $word.chars, $name);
    line-at($source, $from) => "\"$word\" is not a name — names use lower-case letters, digits and single hyphens: \"$name\"."
}

#| `skip a b`, `<- a b`, `(a: text b: text)`: a list without its commas.
sub missing-comma($source, $pos) {
    my $before = $source.substr(0, $pos);
    my @at;
    # The comma goes after the name before the word the parse stopped at ...
    if $source.substr($pos) ~~ /^ <[a..z]> / {
        with $before.match(/ <[a..z0..9]> <?before \s* $> /) { @at.push: .to }
    }
    # ... or one name earlier: in `skip explain review` + `}`, `review` was
    # read as the start of a setting, and the parse stopped after it.
    with $before.match(/ <[a..z0..9]> <?before \h+ <&namish> \s* $> /) { @at.push: .to }
    for @at -> $at {
        my $list = $source.substr(0, $at).match(/ .* <( [ <!after <[a..z0..9-]>> 'skip' <!before <[a..z0..9-]>> | '<-' | '(' ] <-[{}()]>* $ /)
            or next;
        next unless repairs($source, $pos, $at, 0, ',');
        my $next  = $source.substr($at).match(/^ \s* <&namish> /);
        my $shown = ($list.Str ~ ',' ~ $next.Str).subst(/ \s+ /, ' ', :g);
        my $param = $shown.starts-with('(');
        return line-at($source, $at)
            => "separate { $param ?? 'parameters' !! 'names' } with commas: \"{ $param ?? $shown.substr(1).trim !! $shown }\".";
    }
    Nil
}

#| `stge a: x`: a word one or two letters away from a fixed word.
sub misspelled-keyword($source, $pos) {
    my $word = ~($source.substr($pos).match(/^ <[A..Za..z]>+ <!before <[A..Za..z0..9_-]>> /) // return Nil);
    return Nil if $word ∈ WORDS;
    for WORDS.map({ $_ => distance($word, $_) }).grep({ .value <= 2 && .value < $word.chars }).sort(*.value) {
        return line-at($source, $pos) => "\"$word\" is not a keyword — did you mean \"{ .key }\"?"
            if repairs($source, $pos, $pos, $word.chars, .key);
    }
    Nil
}

#| Edit distance: the fewest letters to insert, delete or change.
sub distance(Str $a, Str $b --> Int) {
    my @row = 0 .. $b.chars;
    for 1 .. $a.chars -> $i {
        my @next = $i;
        for 1 .. $b.chars -> $j {
            @next[$j] = min @row[$j] + 1, @next[$j - 1] + 1, @row[$j - 1] + +($a.substr($i - 1, 1) ne $b.substr($j - 1, 1));
        }
        @row = @next;
    }
    @row.tail
}

#| Fill each `use` block's children with the used pipeline's blocks, their
#| ids prefixed with the `use` block's id, and its `file` with the file that
#| pipeline came from. A pipeline that is not known, or one already being
#| expanded (a cycle, reported by C11), gives no children.
sub expanded(@blocks, %pipelines, @stack) {
    @blocks.map(-> $b {
        given $b {
            when Tako::Graph::Use {
                my $used = %pipelines{.pipeline};
                !$used ?? $_ !! .clone(file => $used.file, children => $used.name ∈ @stack ?? () !!
                    expanded($used.blocks, %pipelines, (|@stack, $used.name)).map({ prefixed($_, "{$b.id}/") }).List)
            }
            when Tako::Graph::Loop | Tako::Graph::Parallel {
                .clone(children => expanded(.children, %pipelines, @stack))
            }
            default { $_ }
        }
    }).List
}

sub prefixed($block, Str $prefix) {
    my $copy = $block.clone(|(children => $block.children.map({ prefixed($_, $prefix) }).List
                              if $block.^can('children')));
    $copy.id = $prefix ~ $block.id;
    $copy
}
