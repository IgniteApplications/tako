#| The form of a .tako file, as written down in docs/syntax.md section 6.
#| The grammar checks form only; everything that needs the whole pipeline
#| (unique names, earlier blocks, verdict values, ...) is a later check.
unit grammar Tako::Grammar;

# --- File -------------------------------------------------------------------

rule TOP { <.ws> [ <declaration> ]* }

# --- Declarations ------------------------------------------------------------

proto rule declaration {*}
rule declaration:sym<pipeline> { <sym> <name> '(' [ [ <param> ]+ % ',' ]? ')' '{' [ <block> ]* '}' }
rule declaration:sym<start>    { <sym> <name> '{' [ <setting> ]* '}' }
rule declaration:sym<agent>    { <sym> <name> '{' [ <contract-line> ]* '}' }
rule declaration:sym<skill>    { <sym> <skill> '{' [ <contract-line> ]* '}' }

# --- Parameters ---------------------------------------------------------------

rule  param   { <name> ':' <kind> [ '=' <default> ]? }
token kind    { [ 'text' | 'agent' ] <!before <[a..z0..9-]>> }
rule  default { <string> | <agent-ref> }

# --- Blocks -------------------------------------------------------------------

# `optional` must end at a word boundary, or `optionalx` would be `optional x`.
rule block { [ $<optional>='optional'<!before <[a..z0..9-]>> ]? <step> }

proto rule step {*}
rule step:sym<stage>    { [ $<interactive>='interactive'<!before <[a..z0..9-]>> ]? <sym> <name> ':' <performer> <inputs>? <string>? <condition>? }
rule step:sym<run>      { <sym> <name> ':' [ <string> | <param=.name> ] <condition>? }
rule step:sym<gate>     { <sym> <name> <inputs>? <string>? <condition>? }
rule step:sym<use>      { <sym> <name> ':' <pipeline=.name> <inputs>? <condition>? }
rule step:sym<loop>     { <sym> 'until' <test> ',' 'max' <number> '{' [ <block> ]+ '}' }
rule step:sym<parallel> { <sym> '{' [ <block> ]+ '}' }

token performer { <skill> | <agent-ref> }
token skill     { '/' <name> }

# An agent, optionally of another project: `shop-web/frontend-engineer` (section 10).
token agent-ref { [ <project=.name> '/' ]? <name> }

# --- References and conditions -----------------------------------------------

rule  inputs    { '<-' [ <ref> ]+ % ',' }
token ref       { <name> [ '.' <result> ]? [ $<maybe>='?' ]? }
token result    { [ 'output' | 'verdict' | 'question' | 'diff' ] <!before <[a..z0..9-]>> }
rule  condition { 'when' <test> }
rule  test      { <name> 'is' [ $<not>='not'<!before <[a..z0..9-]>> ]? <value=.name> }

# --- Start, agent, skill ------------------------------------------------------

proto rule setting {*}
rule setting:sym<skip>      { <sym> [ <name> ]+ % ',' }
rule setting:sym<conductor> { <sym> $<conductor>=['tako'|'session']<!before <[a..z0..9-]>> }
rule setting:sym<value>     { <name> [ <string> | <value=.agent-ref> ] }

proto rule contract-line {*}
rule contract-line:sym<task>    { <sym> <string> }
rule contract-line:sym<verdict> { <sym> [ <value=.name> ]+ % '|' }

# --- Basics -------------------------------------------------------------------

token name    { <!keyword> <[a..z]> <[a..z0..9]>* [ '-' <[a..z0..9]>+ ]* }

# A reserved word only when no name character follows: `stage-one` is a name.
token keyword {
    [ pipeline | start | agent | skill | stage | run | gate | use | loop | parallel
    | optional | interactive | until | max | when | is | not | skip | conductor ]
    <!before <[a..z0..9-]>>
}

token number  { <[1..9]> <[0..9]>* }

# Only `\"`, `\\` and `\n` are escapes; a lone backslash is not text.
token string  { '"' [ '\\' <["\\n]> | <-["\\]> ]* '"' }

# `<!ww>` keeps Raku's guard: no whitespace between two word characters,
# so `pipelinep()` and `whenqa is clean` are rejected.
token ws      { <!ww> [ \s+ | '#' \N* ]* }
