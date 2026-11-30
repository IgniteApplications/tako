#| The pipeline builder's writer (api.md §13, syntax.md §9, ADR-014): graph
#| edits applied to the text of a `.tako` file. It splices, it never
#| re-prints: the parser gives every block its span, only the blocks an op
#| touches are written anew, and every other byte stays. Comments are found
#| by the grammar (a `ws` that records what it matches), never by searching
#| for `#`. Pure: text in, text out; the server reads, hashes and writes.
unit module Tako::Builder;

use Tako::Grammar;
use Tako::Actions;
use Tako::Graph;
use Tako::Parse;
use Tako::Runs;
use Tako::Claude;

#| Records every whitespace match, start => end. A comment is whitespace
#| (Grammar.rakumod, `token ws`), so every comment lies inside one of them.
my grammar Spans is Tako::Grammar {
    method ws() {
        my $from = self.pos;
        my $m = callsame;
        %*TAKO-WS{$from} = $m.pos if $m;
        $m
    }
}

#| Why an op is refused: a 400 with the op's index (api.md §13.2).
my class Refused is Exception { has $.message }
sub refuse(Str $message) { die Refused.new(:$message) }

# --- The parsed pipeline -----------------------------------------------------------

#| One block of the edited pipeline: its match, its graph object, its span
#| without the whitespace and comments a `rule` adds after it.
my class Node {
    has $.match;
    has $.block;                # Tako::Graph block
    has $.parent;               # the loop or parallel around it; Nil at the top level
    has @.children;
    has Int $.s;                # first character
    has Int $.e;                # after the last character
    has Int $.pos;              # parents before children, in file order
    method kind { $!block.kind }
    method name { $!block.name }
    #| The loops and parallels around it, outermost first.
    method containers { my @c; my $p = $!parent; while $p.defined { @c.unshift: $p; $p = $p.parent }; @c }
}

my class Doc {
    has Str $.text;
    has Str $.pipeline;
    has $.decl;
    has Int $.end;              # after the pipeline's `}`, before the whitespace and comments after it
    has @.comments;             # (from, to) each, in file order
    has @.strings;              # (from, to) of each block's text, quotes included
    has @.top;
    has @.all;
    has %.named;
    has %.params;
}

#| Start => end of each comment inside the recorded whitespace.
sub comments-in(Str $text, %ws --> List) {
    my %at;
    for %ws.kv -> $from, $to {
        my $i = +$from;
        while $i < $to {
            if $text.substr($i, 1) eq '#' {
                my $j = min($text.index("\n", $i) // $text.chars, +$to);
                %at{$i} = $j;
                $i = $j;
            }
            else { $i++ }
        }
    }
    %at.sort(*.key.Int).map({ (+.key, +.value) }).List
}

#| The text read for editing, or the reason it cannot be.
sub doc(Str $text, Str $pipeline --> Doc) {
    my %*TAKO-WS;
    my $m = Spans.parse($text, actions => Tako::Actions.new) // refuse 'the file does not parse — fix the text first.';
    my $decl = $m<declaration>.first({ .Str.starts-with('pipeline') && ~.<name> eq $pipeline })
        // refuse "the file has no pipeline \"$pipeline\".";
    my %ws = %*TAKO-WS;
    my %back;                   # end => the earliest start of whitespace ending there
    for %ws.kv -> $from, $to { %back{$to} = +$from if !(%back{$to}:exists) || $from < %back{$to} }
    my (@all, %named, @strings);
    my sub build($bm, $parent) {
        my $n = Node.new(match => $bm, block => $bm.made, :$parent, s => $bm.from,
                         e => %back{$bm.to} // $bm.to, pos => +@all);
        @all.push: $n;
        @strings.push: (.from, .to) with $bm<step><string>;
        %named{$n.name} //= $n if $n.name.defined;
        $n.children.push: build($_, $n) for ($bm<step><block> // ()).list;
        $n
    }
    my @top = $decl<block>.map({ build($_, Nil) });
    Doc.new(:$text, :$pipeline, :$decl, end => %back{$decl.to} // $decl.to, comments => comments-in($text, %ws), :@top, :@all, :%named, :@strings,
            params => $decl<param>.map({ ~.<name> => True }).Hash)
}

#| Where the `}` of the pipeline is (a `}` in a comment after it is not).
sub closing(Doc $d --> Int) { $d.end - 1 }

sub line-start(Str $t, Int $p --> Int) {
    my $i = $p > 0 ?? $t.rindex("\n", $p - 1) !! Nil;
    $i.defined ?? $i + 1 !! 0
}

sub hspace(Str $s --> Bool) { so $s ~~ /^ <[\ \t]>* $/ }

#| The indentation of a block's line, or two spaces per level.
sub indent-of(Doc $d, Node $n --> Str) {
    my $ls = line-start($d.text, $n.s);
    my $in = $d.text.substr($ls, $n.s - $ls);
    hspace($in) ?? $in !! '  ' x ($n.containers.elems + 1)
}

#| What goes with a block when it is removed or moved (syntax.md §9): the
#| comment lines directly above it (no blank line between) and a comment
#| at the end of its last line, plus its own lines.
sub region(Doc $d, Node $n) {
    my $t = $d.text;
    my $end = $n.e;
    my $eol = $t.index("\n", $end) // $t.chars;
    my $c = $d.comments.first({ .[0] >= $end && .[0] < $eol });
    $end = $eol < $t.chars ?? $eol + 1 !! $eol if hspace($t.substr($end, ($c ?? $c[0] !! $eol) - $end));
    my $ls = line-start($t, $n.s);
    my $start = hspace($t.substr($ls, $n.s - $ls)) ?? $ls !! $n.s;
    if $start == $ls {
        my $bound = $n.parent.defined ?? $n.parent.s !! $d.decl.from;
        while $start > 0 {
            my $pls = line-start($t, $start - 1);
            my $above = $d.comments.first({ .[0] >= $pls && .[0] < $start - 1 }) // last;
            last unless $above[0] > $bound && $above[1] == $start - 1
                        && hspace($t.substr($pls, $above[0] - $pls));
            $start = $pls;
        }
    }
    ($start, $end)
}

#| Applies (at, length, text) edits that do not overlap. At one place a
#| removal goes before an insertion.
sub spliced(Str $t, @edits --> Str) {
    my $out = $t;
    for @edits.sort({ -.[0], -.[1] }) -> ($at, $len, $with) {
        $out = $out.substr(0, $at) ~ $with ~ $out.substr($at + $len);
    }
    $out
}

# --- Printing a block (syntax.md §9) -------------------------------------------------

sub ref-text(%r --> Str) { %r<ref> ~ (%r<result> ?? ".{%r<result>}" !! '') ~ (%r<maybe> ?? '?' !! '') }

#| A block's parts as the printer takes them; texts keep their source.
sub parts(Node $n --> Hash) {
    my $b = $n.block;
    my $step = $n.match<step>;
    my %p = kind => $b.kind, name => $b.name, optional => $b.optional, inputs => [],
            when => ($b.when.defined ?? %( block => $b.when.block, not => $b.when.negated, value => $b.when.value ) !! Nil);
    given $b.kind {
        when 'stage' | 'gate' | 'use' {
            %p<inputs> = $b.inputs.map({ %( ref => .ref, result => .result, maybe => .maybe ) }).Array;
            %p<string> = ~$_ with $step<string>;
            %p<interactive> = $b.interactive if $b.kind eq 'stage';
            %p<performer>   = ~$step<performer> if $b.kind eq 'stage';
            %p<pipeline>    = ~$step<pipeline> if $b.kind eq 'use';
        }
        when 'run' { %p<command> = ~($step<string> // $step<param>) }
    }
    %p
}

#| One line, in the canonical form.
sub printed(%p --> Str) {
    my @w;
    @w.push: 'optional' if %p<optional>;
    given %p<kind> {
        when 'stage' { @w.push: 'interactive' if %p<interactive>; @w.push: "stage %p<name>: %p<performer>" }
        when 'gate'  { @w.push: "gate %p<name>" }
        when 'run'   { @w.push: "run %p<name>: %p<command>" }
        when 'use'   { @w.push: "use %p<name>: %p<pipeline>" }
    }
    @w.push: '<- ' ~ %p<inputs>.map(&ref-text).join(', ') if %p<inputs>;
    @w.push: %p<string> if %p<string>;
    with %p<when> { @w.push: "when {.<block>} is {.<not> ?? 'not ' !! ''}{.<value>}" }
    @w.join(' ')
}

#| The edits that re-write one block: its text becomes one line; the
#| comments inside it go to the lines above it.
sub rewrite(Doc $d, Node $n, %p --> List) {
    my $t = $d.text;
    my @edits = ($n.s, $n.e - $n.s, printed(%p)),;
    my @inner = $d.comments.grep({ $n.s <= .[0] < $n.e }).map({ $t.substr(.[0], .[1] - .[0]) });
    if @inner {
        my $ls = line-start($t, $n.s);
        my $in = $t.substr($ls, $n.s - $ls);
        @edits.push: hspace($in) ?? ($ls, 0, @inner.map({ "$in$_\n" }).join)
                                 !! ($n.s, 0, @inner.map({ "$_\n" }).join);
    }
    @edits
}

# --- Ops (api.md §13.3) ----------------------------------------------------------------

#| Applies `ops` in order, all or none, to the pipeline `pipeline` of
#| `text`. Returns `{text}`, or `{error, op}` with the op's index from 1.
#| Line breaks come back as LF.
sub apply-ops(Str $text, Str $pipeline, @ops --> Hash) is export {
    my $t = $text.subst("\r\n", "\n", :g);
    for @ops.kv -> $i, $op {
        $t = apply-op($t, $pipeline, $op);
        CATCH { when Refused { return %( error => "Op {$i + 1}: {.message}", op => $i + 1 ) } }
    }
    %( text => $t )
}

sub apply-op(Str $t, Str $pipeline, $op --> Str) {
    refuse 'an op must be an object like {"op": "add-stage", …}.' unless $op ~~ Associative && $op<op> ~~ Str;
    my $d = doc($t, $pipeline);
    my $new = do given $op<op> {
        when 'add-stage'  { add-block($d, $op, 'stage') }
        when 'add-gate'   { add-block($d, $op, 'gate') }
        when 'remove'     { remove-block($d, $op) }
        when 'connect'    { connect($d, $op) }
        when 'disconnect' { disconnect($d, $op) }
        when 'set-agent'  { set-agent($d, $op) }
        when 'rename'     { rename-block($d, $op) }
        when 'set-text'   { set-text($d, $op) }
        when 'move'       { move-block($d, $op) }
        when 'duplicate'  { duplicate($d, $op) }
        when 'wrap-loop'  { wrap-loop($d, $op) }
        when 'set-loop'   { set-loop($d, $op) }
        when 'unwrap'     { unwrap($d, $op) }
        default { refuse "there is no op \"$_\" — use add-stage, add-gate, remove, connect, disconnect, set-agent, "
                       ~ "rename, set-text, move, duplicate, wrap-loop, set-loop or unwrap." }
    };
    # The writer never writes text that does not parse.
    refuse 'the edit would leave text that does not parse.' unless Tako::Grammar.parse($new);
    $new
}

sub text-field($op, Str $key, Bool :$optional --> Str) {
    my $v = $op{$key};
    return Str if $optional && !$v.defined;
    refuse "\"$key\" must be a text." unless $v ~~ Str;
    $v
}

sub test-text($t --> Str) { "{$t.block} is {$t.negated ?? 'not ' !! ''}{$t.value}" }

#| A block in the user's words, never by its id (api.md §21.1): `"qa"`,
#| `the loop "until qa is pass" (line 4)`, `the parallel on line 7`.
sub words(Doc $d, Node $n --> Str) {
    return "\"{$n.name}\"" if $n.name.defined;
    my $line = $d.text.substr(0, $n.s).comb("\n").elems + 1;
    $n.kind eq 'loop' ?? "the loop \"until {test-text($n.block.until)}\" (line $line)" !! "the parallel on line $line"
}

#| The block an op names by id; ids inside a `use` are refused. A loop or
#| parallel (`loop:N`, `parallel:N`) only where `container` allows it
#| (api.md §21.1).
sub block-of(Doc $d, Str $id, Bool :$container --> Node) {
    refuse "\"$id\" is inside a use — edit the pipeline it uses." if $id.contains('/');
    if $id ~~ /^ [ 'loop' | 'parallel' ] ':' / {
        my $n = $d.all.first(*.block.id eq $id) // refuse "there is no block \"$id\".";
        return $n if $container;
        refuse "{words($d, $n)} — only a stage, gate, run or use can be named here.";
    }
    $d.named{$id} // refuse "there is no block \"$id\"."
}

#| A reference as the language writes it, without `?` (api.md §13.3).
sub ref-of(Doc $d, Str $s --> Hash) {
    refuse "write \"{$s.chop}\" without \"?\" — Tako adds it where it is needed." if $s.ends-with('?');
    refuse "\"$s\" is not a reference — write a block or parameter name, like \"build\" or \"build.diff\"."
        unless Tako::Grammar.parse($s, :rule<ref>);
    my ($ref, $result) = $s.split('.', 2);
    refuse "there is no block or parameter \"$ref\"." unless $d.named{$ref} || $d.params{$ref};
    %( :$ref, :$result, maybe => False )
}

sub new-name(Doc $d, $name --> Str) {
    refuse '"name" must be a text.' unless $name ~~ Str;
    refuse "\"$name\" is not a name — use lower-case letters, digits and single hyphens." unless is-name($name);
    refuse "the name \"$name\" is already used — pick another." if $d.named{$name} || $d.params{$name};
    $name
}

sub performer-of(Str $s --> Str) {
    refuse "\"$s\" is not an agent, an agent parameter or a skill." unless Tako::Grammar.parse($s, :rule<performer>);
    $s
}

#| C3: a new reference needs `?` when its block may not have run: it is
#| optional, has a `when`, or sits in an optional loop or parallel that
#| does not hold the taker (`@outer`: the taker's containers).
sub needs-maybe(Doc $d, %ref, @outer --> Bool) {
    my $t = $d.named{%ref<ref>} // return False;
    return True if $t.block.optional || $t.block.when.defined;
    so $t.containers.first(-> $c { $c.block.optional && !@outer.first({ $_ === $c }) })
}

#| Where a new block goes: (position, indentation, containers, prefix).
#| With `after`: below that block's last line; with `before`: above its
#| own comments; else after the pipeline's last block (syntax.md §9).
#| A container named here is a place at its own level, outside it (api.md §21.1).
sub place(Doc $d, $op) { place-at($d, |target($d, $op)) }

#| The block a placing op names and the side: `after`, `before`, or the
#| last block of the pipeline (`after`); `end` in an empty pipeline.
sub target(Doc $d, $op) {
    my $after  = text-field($op, 'after', :optional);
    my $before = text-field($op, 'before', :optional);
    refuse 'give "after" or "before", not both.' if $after.defined && $before.defined;
    return (block-of($d, $after, :container), 'after') with $after;
    return (block-of($d, $before, :container), 'before') with $before;
    $d.top ?? ($d.top.tail, 'after') !! (Nil, 'end')
}

sub place-at(Doc $d, $n, Str $side) {
    if $side eq 'after' {
        my $end = region($d, $n)[1];
        return ($end, indent-of($d, $n), $n.containers, $d.text.substr($end - 1, 1) eq "\n" ?? '' !! "\n");
    }
    return (region($d, $n)[0], indent-of($d, $n), $n.containers, '') if $side eq 'before';
    my $close = closing($d);
    my $ls = line-start($d.text, $close);
    hspace($d.text.substr($ls, $close - $ls)) && $ls > $d.decl.from
        ?? ($ls, '  ', (), '') !! ($close, '  ', (), "\n")
}

sub add-block(Doc $d, $op, Str $kind --> Str) {
    my $name = new-name($d, $op<name>);
    my %p = :$kind, :$name, optional => False, interactive => False, when => Nil;
    %p<performer> = performer-of(text-field($op, 'agent')) if $kind eq 'stage';
    if $kind eq 'gate' && $op<message>.defined {
        refuse '"message" must be a text.' unless $op<message> ~~ Str;
        %p<string> = quoted($op<message>);
    }
    my $list = $op<inputs> // [];
    refuse '"inputs" must be a list of references, like ["task", "build.diff"].'
        unless $list ~~ Positional && $list.all ~~ Str;
    my ($at, $indent, $outer, $prefix) = place($d, $op);
    my @inputs;
    for $list.list -> $s {
        my %r = ref-of($d, $s);
        next if @inputs.first({ .<ref> eq %r<ref> && (.<result> // '') eq (%r<result> // '') });
        %r<maybe> = needs-maybe($d, %r, $outer.list);
        @inputs.push: %r;
    }
    %p<inputs> = @inputs;
    my $text = spliced($d.text, [($at, 0, $prefix ~ $indent ~ printed(%p) ~ "\n"),]);
    $text = reordered($text, $d.pipeline, $name, .<ref>) for @inputs.grep({ $d.named{.<ref>} });
    $text
}

#| The stages, gates and `use`s that take inputs.
sub takes-inputs(Node $n --> Bool) { so $n.kind eq any <stage gate use> }

#| A block, or a loop or parallel with everything in it (api.md §21.2):
#| every input naming a removed block goes. The last block of a container
#| takes the container along (an empty one does not parse).
sub remove-block(Doc $d, $op --> Str) {
    my $n = block-of($d, text-field($op, 'block'), :container);
    $n = $n.parent while $n.parent.defined && $n.parent.children.elems == 1;
    my @gone = with-children($n);
    my %gone-pos = @gone.map({ .pos => True });
    my %gone = @gone.grep(*.name.defined).map({ .name => True });
    my ($s, $e) = region($d, $n);
    my @edits = ($s, $e - $s, ''),;
    for $d.all.grep({ !%gone-pos{.pos} && takes-inputs($_) && .block.inputs.first({ %gone{.ref} }) }) -> $b {
        my %p = parts($b);
        %p<inputs> = %p<inputs>.grep({ !%gone{.<ref>} }).Array;
        @edits.append: rewrite($d, $b, %p);
    }
    spliced($d.text, @edits)
}

sub taker-of(Doc $d, $op --> Node) {
    my $to = block-of($d, text-field($op, 'to'));
    refuse "\"{$to.name}\" is a {$to.kind} — only a stage, gate or use takes inputs." unless takes-inputs($to);
    $to
}

sub connect(Doc $d, $op --> Str) {
    my $feedback = $op<feedback> // False;
    refuse '"feedback" must be true or false.' unless $feedback ~~ Bool;
    my %r = ref-of($d, text-field($op, 'from'));
    my $to = taker-of($d, $op);
    refuse "\"{$to.name}\" cannot take its own result." if %r<ref> eq $to.name;
    my %p = parts($to);
    if $feedback {
        # `FROM?` for the next round (api.md §21.2); nothing moves.
        my $from = $d.named{%r<ref>};
        refuse "feedback needs \"%r<ref>\" and \"{$to.name}\" in one loop, \"%r<ref>\" after \"{$to.name}\"."
            unless $from && $from.pos > $to.pos && common-loop($to, $from);
        with %p<inputs>.first({ .<ref> eq %r<ref> && (.<result> // '') eq (%r<result> // '') }) {
            return $d.text if .<maybe>;
            .<maybe> = True;
        }
        else { %p<inputs>.push: %( |%r, maybe => True ) }
        return spliced($d.text, rewrite($d, $to, %p));
    }
    return $d.text if %p<inputs>.first({ .<ref> eq %r<ref> && (.<result> // '') eq (%r<result> // '') });
    %r<maybe> = needs-maybe($d, %r, $to.containers);
    %p<inputs>.push: %r;
    my $text = spliced($d.text, rewrite($d, $to, %p));
    $d.named{%r<ref>} ?? reordered($text, $d.pipeline, $to.name, %r<ref>) !! $text
}

sub disconnect(Doc $d, $op --> Str) {
    my $from = text-field($op, 'from');
    my $ref = $from.split('.', 2)[0].subst(/ '?' $ /, '');
    refuse "there is no block or parameter \"$ref\"." unless $d.named{$ref} || $d.params{$ref};
    my $to = taker-of($d, $op);
    my %p = parts($to);
    my @keep = %p<inputs>.grep(*<ref> ne $ref);
    return $d.text if @keep == %p<inputs>;
    %p<inputs> = @keep;
    spliced($d.text, rewrite($d, $to, %p))
}

sub set-agent(Doc $d, $op --> Str) {
    my $n = block-of($d, text-field($op, 'block'));
    refuse "\"{$n.name}\" is a {$n.kind} — only a stage has an agent." unless $n.kind eq 'stage';
    my $agent = performer-of(text-field($op, 'agent'));
    my %p = parts($n);
    return $d.text if %p<performer> eq $agent;
    %p<performer> = $agent;
    spliced($d.text, rewrite($d, $n, %p))
}

#| A text as Tako writes it (syntax.md §9, api.md §16.3): with line breaks
#| over several lines, the first right after the quote, each next one two
#| spaces deeper than the block (`indent`), blank lines empty; but only
#| when that reads back exactly (the common indentation is removed),
#| else on one line with `\n`. Escapes: `\"` and `\\` only.
sub written(Str $value, Str $indent --> Str) {
    return quoted($value) unless $value.contains("\n");
    my @lines = $value.split("\n").map({ .subst('\\', '\\\\', :g).subst('"', '\\"', :g) });
    my $deeper = $indent ~ '  ';
    my $s = '"' ~ (@lines[0], |@lines[1..*].map({ $_ eq '' ?? '' !! $deeper ~ $_ })).join("\n") ~ '"';
    Tako::Actions::text-value($s) eq $value ?? $s !! quoted($value)
}

#| `set-text` (api.md §16.2): a stage's task, a gate's message, a run's
#| command. Null or only whitespace removes a task or message.
sub set-text(Doc $d, $op --> Str) {
    my $n = block-of($d, text-field($op, 'block'));
    refuse "\"{$n.name}\" is a use — it has no text of its own." if $n.kind eq 'use';
    refuse '"text" must be a text, or null to remove it.'
        unless $op{'text'}:exists && (!$op<text>.defined || $op<text> ~~ Str);
    my $value = ($op<text> // '').subst("\r\n", "\n", :g);
    my $blank = !$value.trim;
    my $step = $n.match<step>;
    my $old = $step<string> ?? Tako::Actions::text-value(~$step<string>) !! Str;
    my %p = parts($n);
    if $n.kind eq 'run' {
        refuse "\"{$n.name}\" runs the parameter \"{~$step<param>}\" — change it in Text." if $step<param>;
        refuse "a run needs a command — remove \"{$n.name}\" instead." if $blank;
        return $d.text if $value eq $old;
        %p<command> = written($value, indent-of($d, $n));
    }
    elsif $blank {
        return $d.text without $old;
        %p<string>:delete;
    }
    else {
        return $d.text if $old.defined && $value eq $old;
        %p<string> = written($value, indent-of($d, $n));
    }
    spliced($d.text, rewrite($d, $n, %p))
}

sub rename-block(Doc $d, $op --> Str) {
    my $n = block-of($d, text-field($op, 'block'));
    my $old = $n.name;
    return $d.text if ($op<name> // '') eq $old;
    my $new = new-name($d, $op<name>);
    my @edits;
    for $d.all -> $b {
        if $b.kind eq 'loop' {
            # The loop's header is not re-written: only the name in its test.
            if $b.block.until.block eq $old {
                my $m = $b.match<step><test><name>;
                @edits.push: ($m.from, $m.to - $m.from, $new);
            }
            next;
        }
        next if $b.kind eq 'parallel';
        my %p = parts($b);
        my $changed = $b === $n;
        %p<name> = $new if $changed;
        for %p<inputs>.list { if .<ref> eq $old { .<ref> = $new; $changed = True } }
        with %p<when> { if .<block> eq $old { .<block> = $new; $changed = True } }
        @edits.append: rewrite($d, $b, %p) if $changed;
    }
    spliced($d.text, @edits)
}

# --- Order (api.md §13.3, "the taker moves down") -------------------------------------

#| The blocks a block depends on: its inputs and its test, without a loop's
#| feedback (a `?` input or a test naming a block at or after it, both in
#| one loop at some level).
sub depends-on(Doc $d, Node $a --> List) {
    my $b = $a.block;
    my @e;
    @e.append: $b.inputs.map({ (.ref, .maybe) }) if takes-inputs($a);
    @e.push: ($b.when.block, True) if $b.^can('when') && $b.when.defined;
    @e.push: ($b.until.block, True) if $a.kind eq 'loop';
    @e.map(-> ($name, $may-feed) {
        my $t = $d.named{$name} // next;
        my $feedback = $may-feed && $t.pos >= $a.pos
            && $a.containers.first(-> $c { $c.kind eq 'loop' && $t.containers.first({ $_ === $c }) });
        $feedback ?? Empty !! $t
    }).List
}

sub with-children(Node $n) { ($n, |$n.children.map(&with-children)).flat }

#| After `taker` got a reference to `source`: when the taker's unit (the
#| child of the innermost container holding both) comes first, it moves
#| to just after the source's unit, with every unit between them that
#| depends on it, keeping their order. Nothing else moves.
sub reordered(Str $text, Str $pipeline, Str $taker, Str $source --> Str) {
    my $d = doc($text, $pipeline);
    my $T = $d.named{$taker};
    my $S = $d.named{$source};
    my @ct = $T.containers;
    my @cs = $S.containers;
    my $k = 0;
    $k++ while $k < @ct && $k < @cs && @ct[$k] === @cs[$k];
    my $C = $k ?? @ct[$k - 1] !! Nil;
    my $uT = (|@ct, $T)[$k];
    my $uS = (|@cs, $S)[$k];
    refuse "the reference \"$source\" points to a block that runs at the same time in the same parallel — "
         ~ "move one of them out of the parallel." if $C.defined && $C.kind eq 'parallel';
    my @sib = $C.defined ?? $C.children !! $d.top;
    my $iT = @sib.first({ $_ === $uT }, :k);
    my $iS = @sib.first({ $_ === $uS }, :k);
    return $text if $iT > $iS;
    my @range = @sib[$iT .. $iS];
    my %unit;
    for @range.kv -> $i, $u { %unit{.pos} = $i for with-children($u) }
    my %deps;
    for @range.kv -> $i, $u {
        for with-children($u) -> $a {
            for depends-on($d, $a) -> $t {
                my $j = %unit{$t.pos} // next;
                %deps{$i}{$j} = True if $j != $i;
            }
        }
    }
    my %moving = 0 => True;
    loop {
        my $more = (1 .. @range.end).first({ !%moving{$_} && %deps{$_} && %deps{$_}.keys.first({ %moving{$_} }) });
        last without $more;
        %moving{$more} = True;
    }
    refuse "the reference \"$source\" points to a block that comes later — move \"$source\" before \"$taker\"; "
         ~ "it cannot move there, because \"$source\" depends on \"$taker\"." if %moving{@range.end};
    my (@edits, $chunk);
    $chunk = '';
    for %moving.keys.map(+*).sort -> $i {
        my ($s, $e) = region($d, @range[$i]);
        my $piece = $d.text.substr($s, $e - $s);
        $chunk ~= $piece.ends-with("\n") ?? $piece !! "$piece\n";
        @edits.push: ($s, $e - $s, '');
    }
    my $end = region($d, $uS)[1];
    @edits.push: ($end, 0, ($d.text.substr($end - 1, 1) eq "\n" ?? '' !! "\n") ~ $chunk);
    spliced($d.text, @edits)
}

# --- Builder v2: move, duplicate, loops (api.md §21) ---------------------------------

#| The text from `s` to `e`, re-indented from `old` to `new` (syntax.md §9):
#| each line keeps its offset from `old`, never less than `new`. Blank
#| lines and continuation lines of a text stay as they are. A first line
#| that does not start a line gets `new` in front.
sub reindented(Doc $d, Int $s, Int $e, Str $old, Str $new --> Str) {
    my $t = $d.text;
    my $out = '';
    my $p = $s;
    while $p < $e {
        my $nl = $t.index("\n", $p);
        my $to = $nl.defined && $nl < $e ?? $nl + 1 !! $e;
        my $line = $t.substr($p, $to - $p);
        if $p != line-start($t, $p) {
            $out ~= $new ~ $line;
        }
        elsif $d.strings.first({ .[0] < $p < .[1] }) || hspace($line.subst(/\n $/, '')) {
            $out ~= $line;
        }
        else {
            my $w = ~($line ~~ /^ <[\ \t]>* /);
            $out ~= ($w.starts-with($old) ?? $new ~ $w.substr($old.chars) !! $new) ~ $line.substr($w.chars);
        }
        $p = $to;
    }
    $out
}

#| A region's text at a new indentation, ending with a line break.
sub piece(Doc $d, Node $n, Str $indent --> Str) {
    my ($s, $e) = region($d, $n);
    my $piece = reindented($d, $s, $e, indent-of($d, $n), $indent);
    $piece.ends-with("\n") ?? $piece !! "$piece\n"
}

sub common-loop(Node $a, Node $b --> Bool) {
    so $a.containers.first(-> $c { $c.kind eq 'loop' && $b.containers.first({ $_ === $c }) })
}

#| The child of container `c` that holds `n` (or `n` itself).
sub branch(Node $n, Node $c) {
    my @chain = |$n.containers, $n;
    my $i = @chain.first({ $_ === $c }, :k);
    $i.defined ?? @chain[$i + 1] !! Nil
}

#| Two blocks in different branches of one parallel (C8).
sub side-by-side(Node $a, Node $b --> Bool) {
    for $a.containers -> $c {
        next unless $c.kind eq 'parallel' && $b.containers.first({ $_ === $c });
        return True unless branch($a, $c) === branch($b, $c);
    }
    False
}

#| The order problems a move or wrap must not add (api.md §21.3): C2 (an
#| input without `?`, or a test outside a loop, naming a later block), C4
#| (a `?` to a later block outside one loop), C7, C8, C9. Each with a key
#| that names its blocks, never an id or a line.
sub order-problems(Doc $d --> List) {
    my @p;
    for $d.all -> $a {
        my $b = $a.block;
        my @refs;
        @refs.append: $b.inputs.map({ (.ref, .maybe, 'gets') }) if takes-inputs($a);
        @refs.push: ($b.when.block, False, 'tests') if $b.^can('when') && $b.when.defined;
        for @refs -> ($name, $maybe, $verb) {
            my $t = $d.named{$name} // next;
            my %pair = taker => $a.name, source => $name, :$verb;
            if side-by-side($a, $t) {
                @p.push: %( check => 'C8', key => "C8|{$a.name}|$name", |%pair );
                next;
            }
            next if $t.pos < $a.pos;
            my $loop = common-loop($a, $t);
            if $maybe { @p.push: %( check => 'C4', key => "C4|{$a.name}|$name", |%pair ) unless $loop }
            elsif $verb eq 'gets' || !$loop { @p.push: %( check => 'C2', key => "C2|{$a.name}|$name|$verb", |%pair ) }
        }
        if $a.kind eq 'loop' {
            my $t = $d.named{$b.until.block};
            @p.push: %( check => 'C7', key => "C7|{$t.name}", source => $t.name )
                if $t && !$t.containers.first({ $_ === $a });
        }
        if $a.kind eq 'stage' && $b.interactive && $a.containers.first(*.kind eq 'parallel') {
            @p.push: %( check => 'C9', key => "C9|{$a.name}", taker => $a.name );
        }
    }
    @p.List
}

#| The words of a refusal (api.md §21.3). `moved`: the names that moved
#| (with what is inside them); for `wrap-loop` the ones gathered up.
sub problem-text(Doc $d, %p, :%moved, Str :$op --> Str) {
    my ($T, $S, $v) = %p<taker source verb>;
    given %p<check> {
        when 'C7' {
            my $loop = $d.all.first({ .kind eq 'loop' && .block.until.block eq $S });
            ($loop ?? words($d, $loop) !! 'the loop') ~ " tests \"$S\" — it must stay inside the loop."
        }
        when 'C9' { "\"$T\" is a chat — a chat cannot run in a parallel." }
        when 'C8' { "\"$T\" $v \"$S\" — they cannot run side by side in a parallel." }
        when 'C4' {
            %moved{$T} ?? "\"$T\" gets \"$S?\" as feedback in the loop — it must stay in the loop with \"$S\"."
                       !! "\"$T\" gets \"$S?\" as feedback in the loop — \"$S\" must stay in the loop with \"$T\"."
        }
        default {
            $op eq 'wrap-loop' && %moved{$T} && !%moved{$S} ?? "\"$T\" $v \"$S\", which stands between — move \"$S\" first."
                !! $op eq 'move' && %moved{$T}           ?? "\"$T\" $v \"$S\", so it must stay after \"$S\"."
                !! "\"$T\" $v \"$S\", so \"$S\" must stay before \"$T\"."
        }
    }
}

#| The new text of a move, wrap or unwrap, refused when it adds an order
#| problem the text before did not have; else with the `?` that C3 now
#| needs added to the takers (api.md §21.2), never one removed.
sub guarded(Doc $before, Str $text, :%moved, Str :$op --> Str) {
    refuse 'the edit would leave text that does not parse.' unless Tako::Grammar.parse($text);
    my $after = doc($text, $before.pipeline);
    my %had = order-problems($before).map({ .<key> => True });
    my %rank = C7 => 0, C9 => 1, C8 => 2, C4 => 3, C2 => 4;
    with order-problems($after).grep({ !%had{.<key>} }).sort({ %rank{.<check>} }).head {
        refuse problem-text($before, $_, :%moved, :$op);
    }
    my @edits;
    for $after.all.grep(&takes-inputs) -> $a {
        my %p = parts($a);
        my $changed = False;
        for %p<inputs>.list -> $r {
            next if $r<maybe>;
            my $t = $after.named{$r<ref>} // next;
            next unless $t.pos < $a.pos && needs-maybe($after, $r, $a.containers);
            $r<maybe> = True;
            $changed = True;
        }
        @edits.append: rewrite($after, $a, %p) if $changed;
    }
    @edits ?? spliced($text, @edits) !! $text
}

sub names-in(*@nodes --> Hash) { @nodes.map(&with-children).flat.grep(*.name.defined).map({ .name => True }).Hash }

#| `move` (api.md §21.2): a block or container with its comments to the
#| place named, re-indented to its level. Refused, never carried (§21.3).
sub move-block(Doc $d, $op --> Str) {
    my $m = block-of($d, text-field($op, 'block'), :container);
    my ($n, $side) = target($d, $op);
    return $d.text if $n === $m;
    refuse "{words($d, $m)} cannot move into itself." if $n.containers.first({ $_ === $m });
    with $m.parent -> $c {
        if $c.children.elems == 1 && !$n.containers.first({ $_ === $c }) {
            refuse "{words($d, $c)} tests \"{$c.block.until.block}\" — it must stay inside the loop."
                if $c.kind eq 'loop' && names-in($m){$c.block.until.block};
            refuse "{words($d, $m)} is the only block in {words($d, $c)} — unwrap the {$c.kind} instead.";
        }
    }
    my ($at, $indent, $, $prefix) = place-at($d, $n, $side);
    my ($s, $e) = region($d, $m);
    guarded($d, spliced($d.text, [($s, $e - $s, ''), ($at, 0, $prefix ~ piece($d, $m, $indent))]),
            moved => names-in($m), op => 'move')
}

#| `duplicate` (api.md §21.2): a copy right after the block, in the same
#| container, in canonical form; its comments are not copied.
sub duplicate(Doc $d, $op --> Str) {
    my $n = block-of($d, text-field($op, 'block'), :container);
    refuse "{words($d, $n)} — duplicate the blocks inside it." unless $n.name.defined;
    my %p = parts($n);
    %p<name> = new-name($d, $op<name>);
    my $end = region($d, $n)[1];
    my $prefix = $d.text.substr($end - 1, 1) eq "\n" ?? '' !! "\n";
    spliced($d.text, [($end, 0, $prefix ~ indent-of($d, $n) ~ printed(%p) ~ "\n"),])
}

#| A loop's test from `{"block", "not"?, "value"}`.
sub until-of($u --> Hash) {
    refuse '"until" must be like {"block": "qa", "value": "pass"}.'
        unless $u ~~ Associative && $u<block> ~~ Str && is-name($u<block>);
    refuse '"value" must be a verdict, like "pass".' unless $u<value> ~~ Str && is-name($u<value>);
    refuse '"not" must be true or false.' unless !$u<not>.defined || $u<not> ~~ Bool;
    %( block => $u<block>, not => so($u<not>), value => $u<value> )
}

sub max-of($m --> Int) {
    refuse '"max" must be a whole number from 1.' unless $m ~~ Int && $m !~~ Bool && $m >= 1;
    +$m
}

sub until-text(%u --> Str) { "%u<block> is {%u<not> ?? 'not ' !! ''}%u<value>" }

#| `wrap-loop` (api.md §21.2): a new loop where the first of the blocks
#| stood; the others move up to it, in file order, with their comments.
sub wrap-loop(Doc $d, $op --> Str) {
    my $list = $op<blocks>;
    refuse '"blocks" must be a list of one or more blocks, like ["build", "qa"].'
        unless $list ~~ Positional && $list.elems && $list.all ~~ Str;
    my @nodes = $list.map({ block-of($d, $_, :container) });
    with @nodes.first({ !(.parent === @nodes[0].parent) }) {
        refuse "{words($d, @nodes[0])} and {words($d, $_)} are not at one level — "
             ~ "pick blocks of the same loop, parallel or the pipeline itself.";
    }
    refuse "{words($d, $_)} is named twice." with @nodes.first(-> $x { @nodes.grep({ $_ === $x }) > 1 });
    my %u = until-of($op<until>);
    my $max = max-of($op<max>);
    refuse "the loop must test a block inside it — \"%u<block>\" is not." unless names-in(|@nodes){%u<block>};
    @nodes = @nodes.sort(*.pos);
    my $first = @nodes[0];
    my ($s, $e) = region($d, $first);
    my $indent = indent-of($d, $first);
    my $chunk = ($s == line-start($d.text, $s) ?? '' !! "\n") ~ "{$indent}loop until {until-text(%u)}, max $max \{\n";
    my @edits;
    for @nodes -> $n {
        $chunk ~= piece($d, $n, "$indent  ");
        @edits.push: (|region($d, $n), '') unless $n === $first;
    }
    @edits = @edits.map(-> ($a, $b, $w) { ($a, $b - $a, $w) });
    @edits.push: ($s, $e - $s, $chunk ~ "$indent}\n");
    guarded($d, spliced($d.text, @edits), moved => names-in(|@nodes[1..*]), op => 'wrap-loop')
}

#| `set-loop` (api.md §21.2): only the test and the number are spliced.
sub set-loop(Doc $d, $op --> Str) {
    my $n = block-of($d, text-field($op, 'block'), :container);
    refuse "{words($d, $n)}{$n.name.defined ?? " is a {$n.kind}" !! ''} — only a loop has a test." unless $n.kind eq 'loop';
    refuse 'give "until" or "max", or both.' unless $op<until>.defined || $op<max>.defined;
    my $step = $n.match<step>;
    my @edits;
    with $op<until> {
        my %u = until-of($_);
        refuse "the loop must test a block inside it — \"%u<block>\" is not."
            unless $n.children.map(&with-children).flat.first({ .name.defined && .name eq %u<block> });
        my $test = $step<test>;
        @edits.push: ($test<name>.from, $test<value>.to - $test<name>.from, until-text(%u));
    }
    with $op<max> {
        my $max = max-of($_);
        @edits.push: ($step<number>.from, $step<number>.to - $step<number>.from, ~$max);
    }
    spliced($d.text, @edits)
}

#| A loop's feedback inputs (a `?` to a later block of that loop, not also
#| fed back by another loop) removed from the takers in it.
sub without-feedback(Doc $d, Node $c --> Str) {
    my %inside = with-children($c).map({ .pos => True });
    my @edits;
    for with-children($c).grep(&takes-inputs) -> $a {
        my %p = parts($a);
        my @keep = %p<inputs>.grep(-> $r {
            my $t = $d.named{$r<ref>};
            !($r<maybe> && $t && %inside{$t.pos} && $t.pos >= $a.pos
              && !$a.containers.first(-> $x { $x.kind eq 'loop' && !($x === $c) && $t.containers.first({ $_ === $x }) }))
        });
        next if @keep == %p<inputs>;
        %p<inputs> = @keep.Array;
        @edits.append: rewrite($d, $a, %p);
    }
    @edits ?? spliced($d.text, @edits) !! $d.text
}

#| Where a container's `{` is (a `{` in a comment is not).
sub open-brace(Doc $d, Node $c --> Int) {
    my $p = $c.kind eq 'loop' ?? $c.match<step><number>.to !! $d.text.index('parallel', $c.s) + 'parallel'.chars;
    loop {
        my $i = $d.text.index('{', $p);
        with $d.comments.first({ .[0] <= $i < .[1] }) { $p = .[1]; next }
        return $i;
    }
}

#| `unwrap` (api.md §21.2, §21.5): the header and `}` go, the blocks stay
#| one level out. Comments at the end of either line keep their place on a
#| line of their own; the container's comments above stay.
sub unwrap(Doc $d, $op --> Str) {
    my $id = text-field($op, 'block');
    my $c = block-of($d, $id, :container);
    refuse "{words($d, $c)} is a {$c.kind} — only a loop or parallel can be unwrapped." if $c.name.defined;
    my $text = $c.kind eq 'loop' ?? without-feedback($d, $c) !! $d.text;
    my $d2 = $text eq $d.text ?? $d !! doc($text, $d.pipeline);
    $c = $d2.all.first(*.block.id eq $id);
    my $t = $d2.text;
    my $indent = indent-of($d2, $c);
    my $open = open-brace($d2, $c);
    my $close = $c.e - 1;
    my $ls = line-start($t, $c.s);
    my $start = hspace($t.substr($ls, $c.s - $ls)) ?? $ls !! $c.s;
    my $end = region($d2, $c)[1];
    my sub own-line($from, $to) {
        with $d2.comments.first({ $from < .[0] < $to }) { "{$indent}{$t.substr(.[0], .[1] - .[0])}\n" } else { '' }
    }
    my $eol = $t.index("\n", $open) // $t.chars;
    my $out = own-line($open, $eol);
    my $hc = $d2.comments.first({ $open < .[0] < $eol });
    my $inner-s = hspace($t.substr($open + 1, ($hc ?? $hc[0] !! $eol) - $open - 1))
        ?? min($eol + 1, $t.chars) !! region($d2, $c.children[0])[0];
    my $cls = line-start($t, $close);
    my $whole = hspace($t.substr($cls, $close - $cls)) && $cls >= $inner-s;
    my $body = reindented($d2, $inner-s, $whole ?? $cls !! $close, indent-of($d2, $c.children[0]), $indent);
    $body = $body.subst(/ <[\ \t]>+ $/, '') ~ "\n" unless $whole || $body.ends-with("\n");
    $out ~= $body ~ own-line($close, $t.index("\n", $close) // $t.chars);
    guarded($d, spliced($t, [($start, $end - $start, $out),]), op => 'unwrap')
}

# --- New templates (E26) -------------------------------------------------------------

#| The canonical new template (syntax.md §9).
sub new-template-text(Str $name, $purpose? --> Str) is export {
    ($purpose && $purpose.trim ?? "# $name: {$purpose.trim}\n\n" !! '')
        ~ "pipeline {$name}(task: text, context: text = \"\") \{\n}\n"
}

#| The `pipeline NAME` declaration of `text` (\n line ends) and its purpose:
#| the comment lines right above it, blank lines between allowed, each
#| `(from, to)`, first line first. Nil when there is no such pipeline.
sub declaration-of(Str $text, Str $name) {
    my %*TAKO-WS;
    my $m = Spans.parse($text) // return Nil;
    my $decl = $m<declaration>.first({ .Str.starts-with('pipeline') && ~.<name> eq $name }) // return Nil;
    my @comments = comments-in($text, %*TAKO-WS);
    my %back;
    for %*TAKO-WS.kv -> $f, $to { %back{$to} = +$f if !(%back{$to}:exists) || $f < %back{$to} }
    my @purpose;
    my $start = line-start($text, $decl.from);
    while $start > 0 {
        my $pls = line-start($text, $start - 1);
        my $line = $text.substr($pls, $start - 1 - $pls);
        if !@purpose && $line.trim eq '' { $start = $pls; next }
        my $c = @comments.first({ .[0] >= $pls && .[0] < $start - 1 }) // last;
        last unless $c[1] == $start - 1 && hspace($text.substr($pls, $c[0] - $pls));
        @purpose.unshift: $c;
        $start = $pls;
    }
    %( :$decl, purpose => @purpose.List, end => %back{$decl.to} // $decl.to )
}

#| The purpose's first line with a leading `from:` made `name:`.
sub renamed-purpose(Str $line, Str $from, Str $name --> Str) {
    $line.subst(/^ ('#' '|'? \h*) "$from:"/, { "$0$name:" })
}

#| A copy of template `from` in `text` named `name`: its purpose comment
#| (the comment lines above it) and its `pipeline` declaration as written,
#| the name replaced. Nil when `text` has no such pipeline.
sub copied-template-text(Str $text is copy, Str $from, Str $name --> Str) is export {
    $text .= subst("\r\n", "\n", :g);
    my %d = declaration-of($text, $from) // return Nil;
    my @purpose = %d<purpose>.map({ $text.substr(.[0], .[1] - .[0]) });
    @purpose[0] = renamed-purpose(@purpose[0], $from, $name) if @purpose && $from ne $name;
    my $decl = %d<decl>;
    my $n = $decl<name>;
    my $body = $text.substr($decl.from, $n.from - $decl.from) ~ $name
             ~ $text.substr($n.to, %d<end> - $n.to);
    (@purpose ?? @purpose.join("\n") ~ "\n\n" !! '') ~ $body ~ "\n"
}

#| E43 (api.md §27.4 step 4): the whole `text` with pipeline `from` named
#| `name`: its declaration's name and its purpose's leading `from:`, every
#| other byte as it was, line ends too (mixed ones included). Nil when
#| `text` has no such pipeline. `\r\n` is one grapheme, as `\n` is, so the
#| offsets found in the `\n` text are the offsets in `text`.
sub renamed-template-text(Str $text, Str $from, Str $name --> Str) is export {
    my %d = declaration-of($text.subst("\r\n", "\n", :g), $from) // return Nil;
    my $n = %d<decl><name>;
    my $out = $text.substr(0, $n.from) ~ $name ~ $text.substr($n.to);
    with %d<purpose>.head -> $c {
        my $line = $text.substr($c[0], $c[1] - $c[0]);
        $out = $out.substr(0, $c[0]) ~ renamed-purpose($line, $from, $name) ~ $out.substr($c[1]);
    }
    $out
}

# --- Agents for the sidebar (E25) ----------------------------------------------------

#| Every agent the project can run (api.md §13.2 E25): `claude` first, then
#| the agent files of the project and of ~, sorted, the project's winning.
sub agent-details(IO::Path :$repo!, :$home --> List) is export {
    my %contract;
    for contract-files(:$repo, :$home) -> $file {
        %contract{.name} = $_ for parse-file($file.IO.Str, known => %()).agents;
    }
    my %files;
    my @places = ($repo.add('.claude/agents') => 'repository'),
                 |($home.defined ?? ($home.IO.add('.claude/agents') => 'home') !! ());
    for @places -> (:key($dir), :value($source)) {
        for (try $dir.dir(test => *.ends-with('.md')).grep(*.f).eager) // () -> $f {
            %files{$f.basename.subst(/ '.md' $ /, '')} //= ($f => $source);
        }
    }
    my sub detail(Str $name, $file, Str $source) {
        my %c = task => (%contract{$name} andthen .task) // Any,
                verdicts => (%contract{$name} andthen .verdicts.Array) // [];
        return %( :$name, :$source, file => Any, description => 'Plain Claude Code, no agent file.',
                  tools => Any, model => Any, effort => Any, color => Any, prompt => Any, problem => Any, |%c ) without $file;
        my $shown = $file.absolute.starts-with($repo.absolute ~ $*SPEC.dir-sep)
            ?? $file.relative($repo).subst('\\', '/', :g) !! $file.absolute;
        my $text = try $file.slurp;
        return %( :$name, :$source, file => $shown, description => Any, tools => Any, model => Any,
                  effort => Any, color => Any, prompt => Any, |%c, problem => "cannot read the file: {$!.message}" ) without $text;
        my %a = agent-file($text);
        %( :$name, :$source, file => $shown, description => %a<description> // Any,
           tools => (%a<tools> ?? %a<tools>.Array !! Any), model => %a<model> // Any,
           effort => %a<effort> // Any, color => %a<color> // Any,      # api.md §24.2: the frontmatter
           prompt => %a<body>, problem => Any, |%c )
    }
    my @out;
    @out.push: %files<claude>:exists ?? detail('claude', %files<claude>.key, %files<claude>.value)
                                     !! detail('claude', Nil, 'builtin');
    @out.push: detail($_, %files{$_}.key, %files{$_}.value) for %files.keys.grep(* ne 'claude').sort;
    @out.List
}
