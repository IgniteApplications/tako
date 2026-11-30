#| The checks C1-C12 of docs/syntax.md section 7: everything that needs the
#| whole pipeline, run after the grammar has accepted the form. Each failed
#| check is a Problem whose message names the line and the block, says what
#| is wrong and what would fix it.
unit module Tako::Check;

use Tako::Graph;

my constant G = Tako::Graph;

#| The results each kind of block has (syntax.md section 4).
my %results = stage => <output verdict question diff>, run => <output verdict>,
              gate  => <output verdict>, use => <output verdict diff>;

#| The verdict values of blocks that are not stages.
my %fixed-verdicts = run => <ok failed>, gate => <approved rejected>;

# --- The checks -------------------------------------------------------------------

#| All check problems of one file's declarations. %pipelines maps every known
#| pipeline name to its declaration (this file first, then templates);
#| %contracts maps every known agent and skill to its verdict values. A
#| block that is switched off — named in @skip, or in the `skip` of a start
#| in this file — has its own references, test and performer left unchecked.
#| %projects maps each project handle a file may name (`shop-web/qa`,
#| syntax.md §10) to the project's path; a folder name several projects
#| share maps to a list of handle => path instead (the handle undefined
#| when that project has none). Agents of a project are in %contracts as
#| `handle/name`.
sub check(@declarations, :%pipelines, :%contracts, :%projects, Str :$file, :@skip --> List) is export {
    my @*PROBLEMS;
    my $*FILE = $file;
    my %*PROJECTS := %projects;
    my %seen;
    for @declarations.grep(G::Pipeline) -> $p {
        with %seen{$p.name} {
            report 'C11', $p.line, Str, "line {$p.line}, pipeline \"{$p.name}\": a pipeline with this name is "
                ~ "already declared on line {.line} — rename one of them.";
        }
        %seen{$p.name} //= $p;
    }
    my %off;
    %off{.pipeline}.append: .skip».name for @declarations.grep(G::Start);
    for @declarations {
        when G::Pipeline {
            check-pipeline($_, %pipelines, with-inferred(%contracts, $_, %pipelines),
                           skip => (|@skip, |(%off{.name} // ())).Set)
        }
        when G::Start {
            my $p = %pipelines{.pipeline};
            check-start($_, %pipelines, $p ?? with-inferred(%contracts, $p, %pipelines, given => given-agents($_))
                                           !! %contracts)
        }
    }
    @*PROBLEMS.List
}

# --- Verdicts inferred from the tests (ADR-010) -------------------------------------

#| Verdict values for the agents that declare none (syntax.md §7, ADR-010):
#| the values pipeline $p tests on their stages — through `use` too — in the
#| order tested, then `other` for anything else. Agents that declare values,
#| and all skills, are left out: their contract wins. An agent parameter
#| counts as the agent %given names for it, else its default. Returns agent
#| name => values for the agents it infers. Check and runner both use it.
sub inferred-verdicts(G::Pipeline $p, %contracts, :%pipelines, :%given, :@seen --> Hash) is export {
    my %param = $p.parameters.map({ .name => $_ });
    my @entries = entries($p.blocks);
    my %named;
    %named{.name} //= $_ for @entries.grep(*.name.defined);
    my %found;
    for @entries.map(*.block) -> $b {
        my $test = $b ~~ G::Loop ?? $b.until !! ($b.^can('when') ?? $b.when !! Nil);
        with $test andthen %named{.block} andthen .block -> $t {
            my $agent = $t ~~ G::Stage ?? agent-of($t.performer, %param, %given) !! Nil;
            %found{$agent}.push: $test.value if $agent.defined && (%contracts{$agent}:exists) && !%contracts{$agent};
        }
        if $b ~~ G::Use && (my $used = %pipelines{$b.pipeline}) && $used.name ∉ @seen {
            # The used pipeline's agent parameters are filled by this block's inputs.
            my %inner = ($b.inputs Z $used.parameters).map(-> ($in, $param) {
                my $agent = $param.kind eq 'agent' ?? agent-of(G::Performer.new(kind => 'parameter', name => $in.ref), %param, %given) !! Nil;
                $agent.defined ?? ($param.name => $agent) !! Empty
            });
            for inferred-verdicts($used, %contracts, :%pipelines, given => %inner, seen => (|@seen, $p.name)).kv -> $agent, @values {
                %found{$agent}.append: @values.grep(* ne 'other');
            }
        }
    }
    %found.map({ .key => (|.value, 'other').unique.List }).Hash
}

#| The agent that performs a stage, or Nil (a skill, or a parameter with no agent).
sub agent-of(G::Performer $who, %param, %given) {
    given $who.kind {
        when 'agent'     { agent-key($who) }
        when 'parameter' { %given{$who.name} // (%param{$who.name} andthen .kind eq 'agent' ?? .default !! Nil) }
        default          { Nil }
    }
}

#| %contracts with the inferred verdicts of pipeline $p filled in.
sub with-inferred(%contracts, G::Pipeline $p, %pipelines, :%given --> Hash) {
    my %c = %contracts;
    %c{.key} = .value for inferred-verdicts($p, %contracts, :%pipelines, :%given);
    %c
}

#| The agent names a start gives, parameter name => agent.
sub given-agents(G::Start $s --> Hash) is export { $s.values.grep(*.kind eq 'name').map({ .name => .value }).Hash }

#| The key an agent goes by in %contracts: `name`, or `handle/name` for
#| an agent of another project (syntax.md §10).
sub agent-key(G::Performer $who --> Str) { $who.project.defined ?? "{$who.project}/{$who.name}" !! $who.name }

#| What is wrong with an agent written `handle/name`, in plain words with
#| the fix, or Nil when it is fine or has no project (api.md §19.9, C10).
sub project-problem(Str $agent, %contracts) {
    return Nil if $agent.starts-with('/') || !$agent.contains('/');
    my ($handle, $name) = $agent.split('/', 2);
    my $project = %*PROJECTS{$handle};
    without $project {
        return "\"$handle\" is no project Tako knows — add it (New run → Add project…) or check the spelling.";
    }
    if $project ~~ Positional {
        my @with = $project.grep(*.key.defined)».key;
        my $count = $project.elems == 2 ?? 'two' !! ~$project.elems;
        return "\"$handle\" names $count projects ({$project».value.join(', ')}): "
            ~ (@with >= 2 ?? "write {@with.head(*-1).join(', ')} or {@with.tail}." !! "rename one of their folders.");
    }
    return Nil if %contracts{$agent}:exists;
    "project \"$handle\" has no agent \"$name\" — add .claude/agents/$name.md in $project, "
        ~ "declare \"agent $name \{ \}\" in its .tako/agents.tako, or check the spelling."
}

sub report($check, $line, $block, $message) {
    @*PROBLEMS.push: G::Problem.new(:$check, file => $*FILE, :$line, :$block, :$message);
}

#| One entry per block, parents before children, in source order; the
#| blocks inside a `use` are the used pipeline's and are not walked.
class Entry {
    has     $.block;
    has Int $.pos;
    has     @.outer;      # the loops and parallels around it, outermost first
    method name  { $!block.name }
    method label { $!block.name // $!block.id }
    #| The block as the user wrote it, for messages: `block "qa"`,
    #| `the loop "until qa is pass"`, `the parallel`. Never `loop:N`, an
    #| id the user never wrote (it stays in the problem's `block` field).
    method named {
        given $!block {
            when G::Loop     { my $t = .until; "the loop \"until {$t.block} is {$t.negated ?? 'not ' !! ''}{$t.value}\"" }
            when G::Parallel { 'the parallel' }
            default          { "block \"{self.label}\"" }
        }
    }
}

sub entries(@blocks --> List) {
    my @all;
    sub walk(@bs, @outer) {
        for @bs -> $b {
            @all.push: Entry.new(block => $b, pos => +@all, :@outer);
            walk($b.children, (|@outer, $b)) if $b ~~ G::Loop | G::Parallel;
        }
    }
    walk(@blocks, ());
    @all.List
}

sub where(Entry $e) { "line {$e.block.line}, {$e.named}" }

sub check-pipeline(G::Pipeline $p, %pipelines, %contracts, Set :$skip = set()) {
    my @entries = entries($p.blocks);
    my %param   = $p.parameters.map({ .name => $_ });
    my %named;

    # C12 (second part): a default is written in the form of its kind.
    for $p.parameters.grep(*.default.defined) -> $param {
        my $want = $param.kind eq 'text' ?? 'text' !! 'name';
        next if $param.default-form eq $want;
        report 'C12', $param.line, Str, "line {$param.line}, pipeline \"{$p.name}\": the default of \"{$param.name}\" "
            ~ ($want eq 'text'
                ?? "must be a text in quotes, because \"{$param.name}\" is of kind text — write {$param.name}: text = \"{$param.default}\"."
                !! "must be an agent name without quotes, because \"{$param.name}\" is of kind agent — remove the quotes or make it \"{$param.name}: text\".");
    }

    # C1: unique block names, different from the parameters.
    for @entries.grep(*.name.defined) -> $e {
        with %named{$e.name} {
            report 'C1', $e.block.line, $e.name, "{where $e}: the name \"{$e.name}\" is already used by the block on "
                ~ "line {.block.line} — give each block its own name.";
            next;
        }
        report 'C1', $e.block.line, $e.name, "{where $e}: \"{$e.name}\" is also a parameter of pipeline "
            ~ "\"{$p.name}\" — rename the block or the parameter." if %param{$e.name}:exists;
        %named{$e.name} = $e;
    }

    for @entries -> $e {
        my $b = $e.block;
        next if $b.name.defined && $b.name ∈ $skip;    # switched off: its own parts are not checked
        given $b {
            when G::Stage | G::Gate | G::Use {
                check-reference($e, $_, %named, %param) for $b.inputs;
            }
            when G::Run {
                if $b.command.kind eq 'parameter' && !(%param{$b.command.value}:exists) {
                    report 'C2', $b.line, $e.label, "{where $e}: \"{$b.command.value}\" is not a parameter of pipeline "
                        ~ "\"{$p.name}\" — add it as a parameter, or write the command as a text in quotes.";
                }
            }
        }
        check-test($e, $b.when, %named, %param, $p, %pipelines, %contracts) if $b.^can('when') && $b.when.defined;
        check-loop($e, @entries, %named, %param, $p, %pipelines, %contracts) if $b ~~ G::Loop;
        check-parallel($e, @entries) if $b ~~ G::Parallel;
        check-performer($e, %param, %contracts) if $b ~~ G::Stage;
        check-use($e, $p, %param, %pipelines) if $b ~~ G::Use;
    }
}

#| The child of `$container` that holds `$e` (or `$e`'s block itself).
sub branch-of(Entry $e, $container) {
    my @chain = |$e.outer, $e.block;
    my $i = @chain.first({ $_ === $container }, :k);
    $i.defined ?? @chain[$i + 1] !! Nil
}

sub common-outer(Entry $a, Entry $b) { $a.outer.grep({ my $x = $_; $b.outer.first({ $_ === $x }) }) }

#| The parallel that runs `$a` and `$b` side by side, if any.
sub side-by-side(Entry $a, Entry $b) {
    common-outer($a, $b).grep(G::Parallel).first({ !(branch-of($a, $_) === branch-of($b, $_)) })
}

#| C2-C5 and C8 for one input.
sub check-reference(Entry $e, G::Input $in, %named, %param) {
    my $r     = $in.ref;
    my $shown = $r ~ ($in.result ?? ".{$in.result}" !! '') ~ ($in.maybe ?? '?' !! '');
    with %param{$r} {
        report 'C5', $e.block.line, $e.label, "{where $e}: \"$r\" is a parameter and has no results — "
            ~ "write \"$r\" without \".{$in.result}\"." if $in.result;
        return;
    }
    my $t = %named{$r};
    without $t {
        report 'C2', $e.block.line, $e.label, "{where $e}: the reference \"$shown\" names no parameter and no block "
            ~ "of this pipeline — check the spelling.";
        return;
    }
    if side-by-side($e, $t) {
        report 'C8', $e.block.line, $e.label, "{where $e}: the reference \"$shown\" points to a block that runs at the "
            ~ "same time in the same parallel — move one of them out of the parallel.";
        return;
    }
    if $in.result && $in.result ∉ %results{$t.block.kind} {
        report 'C5', $e.block.line, $e.label, "{where $e}: the reference \"$shown\" asks for \"{$in.result}\", which a "
            ~ "{$t.block.kind} block does not have — a {$t.block.kind} has {%results{$t.block.kind}.join(', ')}.";
    }
    my $in-loop = so common-outer($e, $t).first(G::Loop);
    if $t.pos >= $e.pos {
        my $what = $t === $e ?? 'the block itself' !! 'a block that comes later';
        if !$in-loop {
            $in.maybe
                ?? report('C4', $e.block.line, $e.label, "{where $e}: the reference \"$shown\" points to $what, and "
                    ~ "\"?\" allows that only inside the same loop — move \"$r\" before \"{$e.label}\".")
                !! report('C2', $e.block.line, $e.label, "{where $e}: the reference \"$shown\" points to $what — "
                    ~ "move \"$r\" before \"{$e.label}\", or add \"?\" if both are in the same loop.");
        }
        elsif !$in.maybe {
            report 'C3', $e.block.line, $e.label, "{where $e}: the reference \"$shown\" points to $what in the same "
                ~ "loop, which has not run in the first round — write \"$r?\".";
        }
        return;
    }
    if !$in.maybe && (my $why = may-skip($t, $e)) {
        report 'C3', $e.block.line, $e.label, "{where $e}: the reference \"$shown\" points to a block that may not "
            ~ "have run ($why) — write \"$r?\".";
    }
}

#| Why the block of `$t` may not have run before `$e`, or Nil.
sub may-skip(Entry $t, Entry $e) {
    return "\"{$t.name}\" is optional" if $t.block.optional;
    return "\"{$t.name}\" has a when"  if $t.block.when.defined;
    my @own = common-outer($t, $e);
    with $t.outer.first({ my $x = $_; .optional && !@own.first({ $_ === $x }) }) {
        return "it is inside an optional {.kind}";
    }
    Nil
}

#| The verdict values of a block: a list (empty when it has none, with the
#| reason in `why`), or Nil when they cannot be known here.
sub verdicts-of($block, $p, %pipelines, %contracts, :@seen) {
    given $block {
        when G::Run | G::Gate { return %( values => %fixed-verdicts{.kind}.List ) }
        when G::Loop | G::Parallel { return %( values => (), why => "a {.kind} has no verdict" ) }
        when G::Use {
            my $used = %pipelines{.pipeline} // return Nil;
            return Nil if $used.name ∈ @seen;
            my $last = $used.blocks.tail // return %( values => (), why => "pipeline \"{$used.name}\" has no blocks" );
            return verdicts-of($last, $used, %pipelines, %contracts, seen => (|@seen, $used.name));
        }
        when G::Stage {
            my $who = .performer;
            my $name = agent-key($who);
            if $who.kind eq 'parameter' {
                my $param = $p.parameters.first(*.name eq $name);
                return Nil unless $param && $param.kind eq 'agent' && $param.default.defined;
                $name = $param.default;
            }
            return Nil unless %contracts{$name}:exists;
            my @values = %contracts{$name}.List;
            my $what = $name.starts-with('/') ?? 'skill' !! 'agent';
            return %( :@values, why => "its $what \"$name\" declares no verdict values — add a \"verdict\" line to $what \"$name\"" );
        }
    }
}

#| C6 for a `when` or `until` test; C2 for a `when` on a later block.
sub check-test(Entry $e, G::VerdictTest $test, %named, %param, $p, %pipelines, %contracts, :$until) {
    my $x = $test.block;
    my $t = %named{$x};
    without $t {
        report 'C6', $e.block.line, $e.label, "{where $e}: the test names \"$x\", which "
            ~ (%param{$x}:exists ?? 'is a parameter, not a block' !! 'is no block of this pipeline')
            ~ " — test a block that has verdict values.";
        return;
    }
    if !$until && side-by-side($e, $t) {
        report 'C8', $e.block.line, $e.label, "{where $e}: the test names \"$x\", which runs at the same time in the "
            ~ "same parallel — move one of them out of the parallel.";
        return;
    }
    # In the same loop a later block has run in the round before (in the first
    # round the test is false, syntax.md section 3); outside a loop it never has.
    if !$until && $t.pos >= $e.pos && !common-outer($e, $t).first(G::Loop) {
        report 'C2', $e.block.line, $e.label, "{where $e}: the test names \"$x\", which comes later, so the test "
            ~ "is always false — test a block that comes before \"{$e.label}\", or put both in one loop.";
        return;
    }
    my $v = verdicts-of($t.block, $p, %pipelines, %contracts) // return;
    if !$v<values> {
        report 'C6', $e.block.line, $e.label, "{where $e}: \"$x\" has no verdict values to test: {$v<why>}.";
    }
    elsif $test.value ∉ $v<values> {
        report 'C6', $e.block.line, $e.label, "{where $e}: \"{$test.value}\" is not a verdict of \"$x\" — "
            ~ "use one of: {$v<values>.join(', ')}.";
    }
}

#| C7 and C6 for `loop until`.
sub check-loop(Entry $e, @entries, %named, %param, $p, %pipelines, %contracts) {
    my $t = %named{$e.block.until.block};
    if $t && !$t.outer.first({ $_ === $e.block }) {
        report 'C7', $e.block.line, $e.label, "{where $e}: the loop tests \"{$t.name}\", which is not inside the loop "
            ~ "— test a block in the loop, or the loop never sees a new verdict.";
        return;
    }
    check-test($e, $e.block.until, %named, %param, $p, %pipelines, %contracts, :until);
}

#| C9: no interactive stage inside a parallel, also not through a `use`.
sub check-parallel(Entry $e, @entries) {
    return if $e.outer.first(G::Parallel);    # the outermost parallel reports its whole inside, once
    for @entries.grep({ .outer.first({ $_ === $e.block }) }) -> $inner {
        my $b = $inner.block;
        if $b ~~ G::Stage && $b.interactive {
            report 'C9', $b.line, $inner.label, "{where $inner}: an interactive stage cannot run inside parallel — "
                ~ "move \"{$inner.label}\" out of the parallel, or drop \"interactive\".";
        }
        elsif $b ~~ G::Use && (my $s = interactive-in($b.children)) {
            report 'C9', $b.line, $inner.label, "{where $inner}: the pipeline \"{$b.pipeline}\" has an interactive "
                ~ "stage \"{$s.name}\", which cannot run inside parallel — move \"{$inner.label}\" out of the parallel.";
        }
    }
}

sub interactive-in(@blocks) {
    for @blocks -> $b {
        return $b if $b ~~ G::Stage && $b.interactive;
        if $b.^can('children') { .return with interactive-in($b.children) }
    }
    Nil
}

#| C10: every performer is a known agent, an agent parameter or a known skill.
sub check-performer(Entry $e, %param, %contracts) {
    my $who = $e.block.performer;
    my $n   = $who.name;
    given $who.kind {
        when 'parameter' {
            report 'C10', $e.block.line, $e.label, "{where $e}: the performer \"$n\" is a parameter of kind text — "
                ~ "make it \"$n: agent\", or name an agent." if %param{$n}.kind ne 'agent';
        }
        when 'skill' {
            report 'C10', $e.block.line, $e.label, "{where $e}: the skill \"$n\" is not known — declare "
                ~ "\"skill $n \{ \}\" in .tako/agents.tako, or check the spelling." unless %contracts{$n}:exists;
        }
        default {
            with $who.project {
                with project-problem(agent-key($who), %contracts) -> $why { report 'C10', $e.block.line, $e.label, "{where $e}: $why" }
                return;
            }
            report 'C10', $e.block.line, $e.label, "{where $e}: \"$n\" is no known agent — declare \"agent $n \{ \}\" "
                ~ "in .tako/agents.tako, add .claude/agents/$n.md, or check the spelling." unless %contracts{$n}:exists;
        }
    }
}

#| C11: the used pipeline is known, the inputs fit its parameters, no cycle.
sub check-use(Entry $e, G::Pipeline $p, %param, %pipelines) {
    my $b = $e.block;
    my $used = %pipelines{$b.pipeline};
    without $used {
        report 'C11', $b.line, $e.label, "{where $e}: there is no pipeline \"{$b.pipeline}\" — check the spelling, "
            ~ "or add the pipeline.";
        return;
    }
    with cycle($used.name, $p.name, %pipelines, ($p.name,)) -> @path {
        report 'C11', $b.line, $e.label, "{where $e}: pipeline \"{$p.name}\" uses itself "
            ~ (@path == 1 ?? 'directly' !! "through {($p.name, |@path).join(' → ')}")
            ~ " — a pipeline cannot use itself, directly or through others.";
    }
    my @params = $used.parameters;
    my $min    = +@params.grep(!*.default.defined);
    my $given  = +$b.inputs;
    if $given < $min || $given > @params {
        my $takes = $min == @params ?? "$min" !! "$min to {+@params}";
        report 'C11', $b.line, $e.label, "{where $e}: pipeline \"{$used.name}\" takes $takes "
            ~ ($takes eq '1' ?? 'input' !! 'inputs') ~ " ({@params».name.join(', ') || 'none'}), but $given "
            ~ ($given == 1 ?? 'is' !! 'are') ~ " given — give them in that order.";
        return;
    }
    for $b.inputs Z @params -> ($in, $param) {
        my $is-agent = so (%param{$in.ref} andthen .kind eq 'agent');
        next if $is-agent == ($param.kind eq 'agent');
        report 'C11', $b.line, $e.label, "{where $e}: the input \"{$in.ref}\" fills the parameter \"{$param.name}\" "
            ~ "of kind {$param.kind}, " ~ ($is-agent
                ?? "but is a parameter of kind agent — pass a text."
                !! "but is not a parameter of kind agent — pass one.");
    }
}

#| The pipelines from `$from` to `$target` through `use`, or Nil.
sub cycle(Str $from, Str $target, %pipelines, @stack) {
    return ($from,) if $from eq $target;
    return Nil if $from ∈ @stack;
    my $p = %pipelines{$from} // return Nil;
    for entries($p.blocks).map(*.block).grep(G::Use) -> $u {
        with cycle($u.pipeline, $target, %pipelines, (|@stack, $from)) -> @rest { return ($from, |@rest) }
    }
    Nil
}

#| C12 (first part): the start names a known pipeline and fits its parameters;
#| C6 for the tests on stages run by an agent the start gives.
sub check-start(G::Start $s, %pipelines, %contracts) {
    my $at = "line {$s.line}, start \"{$s.pipeline}\"";
    my $p  = %pipelines{$s.pipeline};
    without $p {
        report 'C12', $s.line, Str, "$at: there is no pipeline \"{$s.pipeline}\" — check the spelling, or add the pipeline.";
        return;
    }
    my %given = $s.values.map({ .name => $_ });
    for $p.parameters.grep({ !.default.defined && !(%given{.name}:exists) }) -> $param {
        report 'C12', $s.line, Str, "$at: the parameter \"{$param.name}\" has no default and is not given — add a line "
            ~ ($param.kind eq 'text' ?? "{$param.name} \"...\"." !! "{$param.name} agent-name.");
    }
    my %first;
    for $s.values -> $v {
        with %first{$v.name} {
            report 'C12', $v.line, Str, "line {$v.line}, start \"{$s.pipeline}\": \"{$v.name}\" is already given on line "
                ~ "{.line} — keep one of them.";
        }
        %first{$v.name} //= $v;
    }
    my %param = $p.parameters.map({ .name => True });
    for $s.values.grep({ %param{.name}:!exists }) -> $v {
        report 'C12', $v.line, Str, "line {$v.line}, start \"{$s.pipeline}\": \"{$v.name}\" is not a parameter of "
            ~ "pipeline \"{$p.name}\" — remove it or check the spelling (parameters: {%param.keys.sort.join(', ') || 'none'}).";
    }
    my %kind = $p.parameters.map({ .name => .kind });
    for $s.values.grep({ %kind{.name}:exists }) -> $v {
        my $at-v = "line {$v.line}, start \"{$s.pipeline}\"";
        if %kind{$v.name} eq 'text' && $v.kind ne 'text' {
            report 'C12', $v.line, Str, "$at-v: \"{$v.name}\" is of kind text, so its value must be a text in quotes "
                ~ "— write {$v.name} \"{$v.value}\".";
        }
        elsif %kind{$v.name} eq 'agent' && $v.kind ne 'name' {
            report 'C12', $v.line, Str, "$at-v: \"{$v.name}\" is of kind agent, so its value must be an agent name "
                ~ "without quotes — write {$v.name} agent-name.";
        }
        elsif %kind{$v.name} eq 'agent' && (my $why = project-problem($v.value, %contracts)) {
            report 'C12', $v.line, Str, "$at-v: \"{$v.value}\" given for \"{$v.name}\": $why";
        }
        elsif %kind{$v.name} eq 'agent' && !$v.value.contains('/') && !(%contracts{$v.value}:exists) {
            report 'C12', $v.line, Str, "$at-v: \"{$v.value}\" given for \"{$v.name}\" is no known agent — declare "
                ~ "\"agent {$v.value} \{ \}\" in .tako/agents.tako, add .claude/agents/{$v.value}.md, or check the spelling.";
        }
    }
    # A default that only switched-off blocks would use is not checked.
    my $off = $s.skip».name.Set;
    my $used = entries($p.blocks).map(*.block).grep({ !(.name.defined && .name ∈ $off) }).map({
        when G::Stage { .performer.kind eq 'parameter' ?? .performer.name !! Empty }
        when G::Use   { |.inputs».ref }
        default       { Empty }
    }).Set;
    for $p.parameters.grep({ .kind eq 'agent' && .default.defined && !(%given{.name}:exists)
                             && .name ∈ $used && !(%contracts{.default}:exists) }) -> $param {
        with project-problem($param.default, %contracts) -> $why {
            report 'C12', $s.line, Str, "$at: the default {$param.name} \"{$param.default}\": $why";
            next;
        }
        report 'C12', $s.line, Str, "$at: the default {$param.name} \"{$param.default}\" is not an agent in this "
            ~ "repo — give {$param.name} a value (a line \"{$param.name} agent-name\"), or add the agent "
            ~ "(.claude/agents/{$param.default}.md or \"agent {$param.default} \{ \}\" in .tako/agents.tako).";
    }
    check-given-agents($s, $p, %contracts);
    my %named = entries($p.blocks).grep(*.name.defined).map({ .name => .block });
    for $s.skip -> $k {
        my $b = %named{$k.name};
        next if $b && $b.optional;
        report 'C12', $k.line, $k.name, "line {$k.line}, start \"{$s.pipeline}\": "
            ~ ($b ?? "\"{$k.name}\" cannot be skipped because it is not optional — mark it \"optional\" in the "
                     ~ "pipeline, or remove it from skip."
                  !! "there is no block \"{$k.name}\" in pipeline \"{$p.name}\" — check the spelling.");
    }
}

#| C6 for a test on a stage whose performer is an agent parameter: checked
#| with the agent the start gives (the pipeline alone only knows a default).
sub check-given-agents(G::Start $s, G::Pipeline $p, %contracts) {
    my %param = $p.parameters.map({ .name => $_ });
    my %given = $s.values.grep(-> $v {
        my $param = %param{$v.name};
        $param && $param.kind eq 'agent' && $v.kind eq 'name' && (%contracts{$v.value}:exists)
            && $v.value ne ($param.default // '')
    }).map({ .name => $_ });
    my @entries = entries($p.blocks);
    my %named;
    %named{.name} //= $_ for @entries.grep(*.name.defined);
    for @entries -> $e {
        my $test = $e.block ~~ G::Loop ?? $e.block.until !! ($e.block.^can('when') ?? $e.block.when !! Nil);
        next without $test;
        my $t = %named{$test.block};
        next unless $t && $t.block ~~ G::Stage && $t.block.performer.kind eq 'parameter';
        my $v = %given{$t.block.performer.name} // next;
        my @values = %contracts{$v.value}.List;
        next if $test.value ∈ @values;
        report 'C6', $v.line, $e.label, "line {$v.line}, start \"{$s.pipeline}\": {$e.named} on line "
            ~ "{$e.block.line} tests \"{$test.block} is {$test.value}\", but \"{$test.block}\" is run by \"{$v.value}\" "
            ~ "(given for \"{$v.name}\"), which " ~ (@values
                ?? "has the verdicts {@values.join(', ')} — give an agent with the verdict \"{$test.value}\", or change the test."
                !! "declares no verdict values — add a \"verdict\" line to agent \"{$v.value}\", or give another agent.");
    }
}
