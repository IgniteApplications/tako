#| The stage graph and the other declarations of a .tako file, as plain data.
#| `data` gives exactly the JSON shape of docs/api.md section 4; nothing here
#| has behaviour beyond accessors. Shared contract with the runner and the UI.
unit module Tako::Graph;

# --- Parts ------------------------------------------------------------------

class Parameter {
    has Str $.name;
    has Str $.kind;       # text | agent
    has Str $.default;    # undefined when none
    has Str $.default-form; # text | name: how the default was written (for C12); not in the JSON
    has Int $.line;
    method data { %( :$!name, :$!kind, default => $!default // Any, :$!line ) }
}

class Performer {
    has Str $.kind is rw; # agent | skill | parameter (set by the pipeline)
    has Str $.name;       # skills keep their slash: /code-review
    has Str $.project;    # the handle of `shop-web/qa` (syntax.md section 10); undefined when not prefixed
    method data { %( :$!kind, :$!name, project => $!project // Any ) }
}

class Input {
    has Str  $.ref;
    has Str  $.result;    # output | verdict | question | diff; undefined when not written
    has Bool $.maybe;     # the `?`
    method data { %( :$!ref, result => $!result // Any, :$!maybe ) }
}

#| `NAME is [not] VALUE`, used by `when` and `loop until`.
class VerdictTest {
    has Str  $.block;
    has Bool $.negated;   # the `not`
    has Str  $.value;
    method data { %( :$!block, not => $!negated, :$!value ) }
}

class Command {
    has Str $.kind;       # text | parameter
    has Str $.value;      # the command, or the parameter's name
    method data { $!kind eq 'text' ?? %( :$!kind, :$!value ) !! %( :$!kind, name => $!value ) }
}

sub maybe-data($part) { $part.defined ?? $part.data !! Any }

# --- Blocks -----------------------------------------------------------------

role Block {
    has Str  $.id is rw;  # the name, or loop:N / parallel:N; prefixed inside a `use`
    has Str  $.name;      # undefined for loop and parallel
    has Int  $.line;
    has Bool $.optional = False;
    method kind { ... }
    method common { %( :$!id, kind => self.kind, name => $!name // Any, :$!line, :$!optional ) }
}

class Stage does Block {
    has Bool        $.interactive = False;
    has Performer   $.performer;
    has Input       @.inputs;
    has Str         $.task;
    has VerdictTest $.when;
    method kind { 'stage' }
    method data {
        %( |self.common, :$!interactive, performer => $!performer.data,
           inputs => [@!inputs».data], task => $!task // Any, when => maybe-data($!when) )
    }
}

class Run does Block {
    has Command     $.command;
    has VerdictTest $.when;
    method kind { 'run' }
    method data { %( |self.common, command => $!command.data, when => maybe-data($!when) ) }
}

class Gate does Block {
    has Input       @.inputs;
    has Str         $.message;
    has VerdictTest $.when;
    method kind { 'gate' }
    method data {
        %( |self.common, inputs => [@!inputs».data], message => $!message // Any,
           when => maybe-data($!when) )
    }
}

class Use does Block {
    has Str         $.pipeline;
    has Str         $.file;       # where the used pipeline was read from; children's lines refer to it
    has Input       @.inputs;
    has VerdictTest $.when;
    has             @.children;   # the used pipeline's blocks, filled in by Tako::Parse
    method kind { 'use' }
    method data {
        %( |self.common, :$!pipeline, file => $!file // Any, inputs => [@!inputs».data], when => maybe-data($!when),
           children => [@!children».data] )
    }
}

class Loop does Block {
    has VerdictTest $.until;
    has Int         $.max;
    has             @.children;
    method kind { 'loop' }
    method data { %( |self.common, until => $!until.data, :$!max, children => [@!children».data] ) }
}

class Parallel does Block {
    has @.children;
    method kind { 'parallel' }
    method data { %( |self.common, children => [@!children».data] ) }
}

# --- Declarations ---------------------------------------------------------------

class Pipeline {
    has Str       $.name;
    has Str       $.file;
    has Int       $.line;
    has Parameter @.parameters;
    has           @.blocks;
    method data {
        %( pipeline => $!name, file => $!file // Any, :$!line,
           parameters => [@!parameters».data], blocks => [@!blocks».data] )
    }
}

#| One `NAME "text"` or `NAME agent-name` line of a start.
class Value {
    has Str $.name;
    has Str $.kind;       # text | name
    has Str $.value;
    has Int $.line;
    method data { %( :$!name, :$!kind, :$!value, :$!line ) }
}

class Skip {
    has Str $.name;
    has Int $.line;
    method data { %( :$!name, :$!line ) }
}

class Start {
    has Str   $.pipeline;
    has Int   $.line;
    has Value @.values;
    has Skip  @.skip;
    has Str   $.conductor = 'tako';
    method data {
        %( :$!pipeline, :$!line, values => [@!values».data], skip => [@!skip».data], :$!conductor )
    }
}

#| What `agent` and `skill` declare: a standard task and verdict values.
role Contract {
    has Str $.name;       # skills keep their slash
    has Int $.line;
    has Str $.task;
    has Str @.verdicts;
    method data { %( :$!name, :$!line, task => $!task // Any, verdicts => [@!verdicts] ) }
}

class Agent does Contract { }
class Skill does Contract { }

# --- Result of reading a file ------------------------------------------------------

#| A syntax error, an unreadable file (check `parse`) or a failed check C1-C12.
class Problem {
    has Str $.check = 'parse';  # parse | C1 ... C12 (docs/api.md E2)
    has Str $.file;
    has Int $.line;
    has Str $.block;      # undefined when the problem is not about one block
    has Str $.message;    # plain words, starts with "line N"
    method Str  { $!message }
    method data { %( :$!check, file => $!file // Any, :$!line, block => $!block // Any, :$!message ) }
}

class Parsed {
    has Str     $.file;
    has         @.declarations;   # in source order
    has Problem @.problems;
    method ok        { !@!problems }
    method pipelines { @!declarations.grep(Pipeline).List }
    method starts    { @!declarations.grep(Start).List }
    method agents    { @!declarations.grep(Agent).List }
    method skills    { @!declarations.grep(Skill).List }
    method pipeline(Str $name) { self.pipelines.first(*.name eq $name) }
}
