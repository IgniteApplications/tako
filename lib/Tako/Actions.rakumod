#| Turns a Tako::Grammar parse into Tako::Graph objects: one method per rule,
#| named as the rule. Pipeline-wide work that is not a check (performer
#| kinds, loop:N / parallel:N ids) happens in the pipeline method; `use`
#| children are filled in later by Tako::Parse, which sees the whole file.
unit class Tako::Actions;

use Tako::Graph;

has Str $.file;

#| Line number (from 1) of a match's first character.
sub line-of($/ --> Int) { $/.orig.substr(0, $/.from).comb("\n").elems + 1 }

#| The value of a `string` match (syntax.md section 2): drop the quotes, keep
#| line breaks, remove the indentation common to the continuation lines
#| (blank ones do not count), then unescape `\"`, `\\` and `\n`. A `\n` is
#| a line break the indentation rule never touches (start-text relies on it).
our sub text-value(Str $quoted --> Str) is export(:text) {
    my ($first, @rest) = $quoted.substr(1, *-1).split("\n");
    my @indents = @rest.grep(/\S/).map({ ~.match(/^ <[\ \t]>* /) });
    my $common  = @indents[0] // q{};
    $common     = common-prefix($common, $_) for @indents;
    @rest = @rest.map({ .starts-with($common) ?? .substr($common.chars) !! .subst(/^ <[\ \t]>+ /, '') });
    ($first, |@rest).join("\n").subst(/ '\\' (<["\\n]>) /, { $0 eq 'n' ?? "\n" !! ~$0 }, :g)
}

sub common-prefix(Str $a, Str $b --> Str) {
    my $n = 0;
    $n++ while $n < $a.chars && $n < $b.chars && $a.substr($n, 1) eq $b.substr($n, 1);
    $a.substr(0, $n)
}

sub inputs-of($/) { $<inputs> ?? $<inputs>.made !! () }
sub when-of($/)   { $<condition> ?? $<condition>.made !! Tako::Graph::VerdictTest }

#| All blocks, parents before children, in source order.
sub walk(@blocks) {
    gather for @blocks -> $b {
        take $b;
        if $b ~~ Tako::Graph::Loop | Tako::Graph::Parallel { take $_ for walk($b.children) }
    }
}

# --- File -------------------------------------------------------------------

method TOP($/) { make $<declaration>».made.List }

# --- Declarations ------------------------------------------------------------

method declaration:sym<pipeline>($/) {
    my @parameters = $<param>».made;
    my @blocks     = $<block>».made;
    my %is-param   = @parameters.map({ .name => True });
    my %count;
    for walk(@blocks) -> $b {
        $b.id = "{$b.kind}:{++%count{$b.kind}}" if $b ~~ Tako::Graph::Loop | Tako::Graph::Parallel;
        $b.performer.kind = 'parameter'
            if $b ~~ Tako::Graph::Stage && $b.performer.kind eq 'agent' && !$b.performer.project.defined
               && %is-param{$b.performer.name};
    }
    make Tako::Graph::Pipeline.new(name => ~$<name>, :$!file, line => line-of($/), :@parameters, :@blocks);
}

method declaration:sym<start>($/) {
    my @settings = $<setting>.map(*.made);
    make Tako::Graph::Start.new(
        pipeline  => ~$<name>,
        line      => line-of($/),
        values    => @settings.grep(Tako::Graph::Value),
        skip      => @settings.grep(Tako::Graph::Skip),
        |(conductor => $_ with @settings.grep(Str).tail),
    );
}

method declaration:sym<agent>($/) { make self!contract(Tako::Graph::Agent, ~$<name>, $/) }
method declaration:sym<skill>($/) { make self!contract(Tako::Graph::Skill, ~$<skill>, $/) }

method !contract($class, $name, $/) {
    my @lines = $<contract-line>».made;
    $class.new(
        :$name,
        line     => line-of($/),
        verdicts => @lines.grep(Positional).map(|*),
        |(task => $_ with @lines.grep(Str).tail),
    )
}

# --- Parameters ---------------------------------------------------------------

method param($/) {
    make Tako::Graph::Parameter.new(
        name => ~$<name>, kind => ~$<kind>, line => line-of($/),
        |(%(default => .made, default-form => (.<string> ?? 'text' !! 'name')) with $<default>),
    );
}

method default($/) { make $<string> ?? $<string>.made !! ~$<agent-ref> }

# --- Blocks -------------------------------------------------------------------

method block($/) { make $<step>.made.clone(optional => so($<optional>), line => line-of($/)) }

method step:sym<stage>($/) {
    make Tako::Graph::Stage.new(
        id => ~$<name>, name => ~$<name>,
        interactive => so($<interactive>),
        performer   => $<performer>.made,
        inputs      => inputs-of($/),
        |(task => .made with $<string>),
        when        => when-of($/),
    );
}

method step:sym<run>($/) {
    make Tako::Graph::Run.new(
        id => ~$<name>, name => ~$<name>,
        command => $<string>
            ?? Tako::Graph::Command.new(kind => 'text', value => $<string>.made)
            !! Tako::Graph::Command.new(kind => 'parameter', value => ~$<param>),
        when => when-of($/),
    );
}

method step:sym<gate>($/) {
    make Tako::Graph::Gate.new(
        id => ~$<name>, name => ~$<name>,
        inputs => inputs-of($/),
        |(message => .made with $<string>),
        when   => when-of($/),
    );
}

method step:sym<use>($/) {
    make Tako::Graph::Use.new(
        id => ~$<name>, name => ~$<name>,
        pipeline => ~$<pipeline>,
        inputs   => inputs-of($/),
        when     => when-of($/),
    );
}

method step:sym<loop>($/) {
    make Tako::Graph::Loop.new(until => $<test>.made, max => +$<number>, children => $<block>».made);
}

method step:sym<parallel>($/) {
    make Tako::Graph::Parallel.new(children => $<block>».made);
}

#| A plain name is an agent until the pipeline finds it among its parameters;
#| one with a project in front (`shop-web/qa`) is always an agent.
method performer($/) {
    with $<skill> { return make Tako::Graph::Performer.new(kind => 'skill', name => ~$_) }
    my $a = $<agent-ref>;
    make Tako::Graph::Performer.new(kind => 'agent', name => ~$a<name>, |(project => ~$_ with $a<project>));
}

# --- References and conditions -----------------------------------------------

method inputs($/) { make $<ref>».made.List }

method ref($/) {
    make Tako::Graph::Input.new(
        ref => ~$<name>, maybe => so($<maybe>),
        |(result => ~$_ with $<result>),
    );
}

method condition($/) { make $<test>.made }

method test($/) {
    make Tako::Graph::VerdictTest.new(block => ~$<name>, negated => so($<not>), value => ~$<value>);
}

# --- Start, agent, skill ------------------------------------------------------

method setting:sym<skip>($/) {
    make $<name>.map({ Tako::Graph::Skip.new(name => ~$_, line => line-of($_)) }).Slip;
}

method setting:sym<conductor>($/) { make ~$<conductor> }

method setting:sym<value>($/) {
    make Tako::Graph::Value.new(
        name  => ~$<name>,
        kind  => $<string> ?? 'text' !! 'name',
        value => $<string> ?? $<string>.made !! ~$<value>,
        line  => line-of($/),
    );
}

method contract-line:sym<task>($/)    { make $<string>.made }
method contract-line:sym<verdict>($/) { make $<value>.map(~*).Array }

# --- Basics -------------------------------------------------------------------

method string($/) { make text-value(~$/) }
