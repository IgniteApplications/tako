# Grammar training

> **Note (2026-11-25):** agents now write the grammar; it is no longer a
> hand-written exercise. `lib/Tako/Grammar.rakumod` exists and passes all five
> lessons. The lessons below stay as they are: their tests in `xt/grammar/`
> are the grammar's acceptance suite.

Five lessons that take you from an empty file to a grammar that parses every
pipeline in [examples.md](examples.md). Each lesson has a prepared test file
in `xt/grammar/`. You write the grammar; the tests tell you when a lesson is
done.

What is given and what is yours:

- **Given:** the syntax ([syntax.md](syntax.md)), the rule names (its
  section 6) and the tests. The tests were run against a throwaway grammar
  to make sure they are correct and can all pass together.
- **Yours:** every line of `lib/Tako/Grammar.rakumod`.

The examples in this guide use a made-up mini language about colours and
sizes, not Tako's, so that each idea is shown without giving the solution
away. Every example was run on Rakudo 2026.11.

## Setup

1. Create `lib/Tako/Grammar.rakumod` with one line:

   ```raku
   unit grammar Tako::Grammar;
   ```

   `unit` means "the rest of this file is the body", so you need no braces
   around the rules.

2. Add the module to `provides` in `META6.json`, next to `Tako`:

   ```json
   "Tako::Grammar": "lib/Tako/Grammar.rakumod"
   ```

3. Run a lesson's tests:

   ```
   raku -Ilib xt/grammar/01-basics.rakutest
   ```

   Every line starting with `not ok` is one case to fix. The tests live in
   `xt/` rather than `t/` so that the GitHub workflow, which runs `t/`, stays
   green while you work. Move each file to `t/` when it passes.

## How to work

One rule at a time, in this loop:

1. Write or change one rule.
2. Try it alone, without the rest of the grammar:

   ```raku
   say Tako::Grammar.parse('approve-spec', :rule<name>);
   ```

   `:rule<name>` starts at that rule instead of `TOP`. You see the match or
   `Nil`.
3. Run the lesson's test file.

When a parse returns `Nil` and you cannot see why:

- **Shrink the input.** Remove parts until it parses; the last part you
  removed is where it fails.
- **Trace it.** Install once with `zef install Grammar::Debugger`, then put
  `use Grammar::Tracer;` at the top of the grammar file. Every rule is
  printed as it is tried, with the result. Remove the line when done.

---

## Lesson 1: the smallest pieces

**Goal:** `name`, `keyword`, `string`, `number`, `ws`.
**Tests:** `xt/grammar/01-basics.rakutest`

### Ideas you need

**Character classes.** `<[a..z]>` is one character from the set;
`<-[']>` is one character *not* in the set.

```raku
grammar L1 {
    token word   { <[a..z]>+ }
    token quoted { "'" <-[']>* "'" }
}
say L1.parse('hello', :rule<word>).defined;      # True
say L1.parse('Hello', :rule<word>).defined;      # False
say L1.parse("'a b'", :rule<quoted>).defined;    # True
```

**Looking without taking.** `<!before X>` succeeds if X does *not* come
next, and consumes nothing. `<!rule>` does the same with a whole rule: "this
rule must not match here".

```raku
grammar L1b {
    token colour   { <!reserved> <word> }
    token reserved { [ none | auto ] <!before <[a..z]>> }
    token word     { <[a..z]>+ }
}
say L1b.parse('red',         :rule<colour>).defined;   # True
say L1b.parse('none',        :rule<colour>).defined;   # False, reserved
say L1b.parse('nonexistent', :rule<colour>).defined;   # True, only starts with one
```

`reserved` needs the `<!before ...>` at its end. Without it, `nonexistent`
would count as reserved because it begins with `none`.

**Grouping.** `[ ... ]` groups without capturing. `[ a | b ]` is "a or b".

### Watch out

- Write the lookahead as `<!before <[a..z]>>`. The shorter `<![a..z]>` did
  not work in my test on this Rakudo version.
- In a `string`, a backslash is allowed only as `\"`, `\\` or `\n`; each
  pair is one unit. Handle those before "any character except a quote or a
  backslash", or `\"` ends the string early. Any other backslash is an
  error (`"a\tb"` does not parse). `\n` was added on 2026-11-26.
- Your own `ws` replaces Raku's. Raku's default refuses to match between
  two word characters, which is what stops `pipelinep` from being read as
  `pipeline p`. Keep that by starting your `ws` with `<!ww>` ("not between
  two word characters"). Lesson 3 has a test for it.

---

## Lesson 2: references and conditions

**Goal:** `result`, `ref`, `inputs`, `test`, `condition`.
**Tests:** `xt/grammar/02-references.rakutest`

### Ideas you need

**Naming a capture yourself.** `$<big>='!'` matches `!` and stores it under
`big`. To make it optional, put the whole thing in brackets and mark the
brackets: `[ $<big>='!' ]?`.

**Lists with a separator.** `X+ % ','` is one or more X separated by
commas.

**`token` or `rule`.** In a `rule`, each space in the pattern allows
whitespace in the input. In a `token`, none is allowed.

```raku
grammar L2 {
    token word  { <[a..z]>+ }
    token size  { <word> [ $<big>='!' ]? }
    rule  sizes { 'sizes' [ <size> ]+ % ',' }
}
my $m = L2.parse('wide!', :rule<size>);
say ~$m<word>;                                               # wide
say so $m<big>;                                              # True
say so L2.parse('wide', :rule<size>)<big>;                   # False
say L2.parse('sizes a , b!, c', :rule<sizes>)<size>.elems;   # 3
```

`size` is a `token` because `wide !` with a space should not be valid.
`sizes` is a `rule` because spaces around the commas should be.

### Watch out

- **The brackets around the list item matter.** `<size>+ % ','` in a rule
  accepts `a, b` but not `a , b`. `[ <size> ]+ % ','` accepts both.
- **`$<big>='!'?` is not the same as `[ $<big>='!' ]?`.** The first always
  creates the capture, empty when nothing matched, so `$m<big>` is true
  even without a `!`. The tests check for this.
- The tests look for captures by name: `<name>`, `<result>` and `<maybe>`
  in `ref`; `<name>`, `<not>` and `<value>` in `test`. `<value=.name>` uses
  the rule `name` but stores the match as `value`.

---

## Lesson 3: a pipeline with stages and gates

**Goal:** `TOP`, `declaration` (only `pipeline`), `param`, `kind`,
`default`, `block`, `step` (only `stage` and `gate`), `performer`, `skill`.
**Tests:** `xt/grammar/03-pipeline.rakutest`

### Ideas you need

**One name, several variants.** `proto` declares that a rule has variants.
Each variant is `name:sym<label>`, and `<sym>` inside it matches the label
as text.

```raku
grammar L3 {
    rule  TOP { <.ws> <entry>* }

    proto rule entry {*}
    rule  entry:sym<colour> { <sym> <word> }
    rule  entry:sym<size>   { <sym> <number> 'px'? }

    token word   { <[a..z]>+ }
    token number { \d+ }
}
my $m = L3.parse(' colour red  size 12 px colour blue');
say $m<entry>.elems;         # 3
say ~$m<entry>[1]<number>;   # 12
```

**Whitespace at the very start.** A rule allows whitespace *after* each
part, not before the first. `<.ws>` at the start of `TOP` lets a file begin
with a blank line or a comment. The dot means "match but do not capture".

**Optional parts in a fixed order.** `<a>? <b>? <c>?` accepts any subset as
long as the order is kept. That is all the stage line needs.

### Watch out

- `$<sym>` was empty in my tests on this Rakudo version, in rules and in
  tokens. Do not rely on it to find out which variant matched. You will not
  need it: in lesson 6 the action method's own name tells you.
- Add the variants one at a time. Get an empty `pipeline p() { }` parsing
  first, then parameters, then `stage`, then `gate`.
- `declaration` and `step` are both `proto` rules. Start `declaration` with
  only the `pipeline` variant; the others come in lesson 5.

---

## Lesson 4: the remaining blocks

**Goal:** the `step` variants `run`, `loop`, `parallel`, `use`; `optional`;
`interactive`.
**Tests:** `xt/grammar/04-blocks.rakutest`

### Ideas you need

**A rule that contains itself.** A group contains items, and an item can be
a group. Nothing special is needed; a rule may call a rule that calls it.

**A word in front that changes the meaning.** Capture it by name so you can
ask later whether it was there.

```raku
grammar L4 {
    rule  TOP   { <item>* }
    rule  item  { [ $<loud>='loud' ]? [ <word> | <group> ] }
    rule  group { '{' <item>+ '}' }
    token word  { <!before 'loud' <.wb>> <[a..z]>+ }
}
my $m = L4.parse('a { b loud { c d } } loud e');
say $m.defined;              # True
say $m<item>.elems;          # 3
say so $m<item>[2]<loud>;    # True
```

`<.wb>` is a word boundary. It makes `loud` a marker only when it stands
alone, so `louder` remains an ordinary word.

### Watch out

- `optional` belongs to `block`, `interactive` to the `stage` variant. That
  is why `interactive gate` is rejected by the grammar while `optional gate`
  is fine.
- `optionalstage a: x` must be rejected. Your `<!ww>` in `ws` from lesson 1
  does this if `optional` is followed by whitespace in a rule; if you match
  `optional` in a token, end it with `<.wb>`.
- The last subtest reads the five pipelines out of `docs/examples.md`. Run
  the tests from the repository root so the file is found.

---

## Lesson 5: run files and contracts

**Goal:** the `declaration` variants `start`, `agent`, `skill`; `setting`;
`contract-line`.
**Tests:** `xt/grammar/05-declarations.rakutest`

Nothing new is needed here; it is `proto` variants and lists again, which
makes it a good check of whether lessons 2 and 3 have settled.

### Watch out

- `setting` has three variants: `skip`, `conductor`, and "any parameter
  name with a value". The first two are reserved words, so `name` already
  refuses them and the third variant cannot swallow them by accident.
- `skip fit explain conductor session` must read as a skip of two names
  followed by a conductor setting. This works for the same reason.
- The verdict list is separated by `|`. Inside a pattern a bare `|` means
  "or", so quote it: `'|'`.

---

## After the grammar

Two more lessons follow once these five pass. I have not written tests for
them yet, because what they check depends on the shape of the stage graph
you choose.

| Lesson | Topic | Result |
|---|---|---|
| 6 | The actions class: `make` and `.made`, one method per rule | A parsed file becomes a data structure |
| 7 | The checks C1 to C12 from [syntax.md](syntax.md), section 7 | Error messages that name the block and the line |
