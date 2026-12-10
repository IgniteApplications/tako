#| The runs of one repository as the API shows them (docs/api.md E1, E2):
#| each folder in `.tako/runs/` with a `run.tako` (ADR-007), read and
#| folded on every call. Nothing here is cached; the files are the truth
#| (E33's memo, api.md §15.4, §18.2, lives in Tako::Attention).
#|
#| Templates are the pipelines in the `*.tako` files directly in the
#| repository's `.tako/` and in `~/.tako/` (the same two places as the
#| agent contracts), then the ones shipped in resources/templates/. The
#| repository's win, then ~/.tako's.
unit module Tako::Runs;

use Tako::Grammar;
use Tako::Graph;
use Tako::Parse;
use Tako::EventLog;
use Tako::State;
use Tako::Projects;
use Tako::Statuses;
use Tako::Claude;

class Template {
    has Str $.file;                     #= as shown in the graph: relative to the repository if inside it
    has Tako::Graph::Pipeline $.pipeline;
    has Str $.text;                     #= the declaration as written, for freezing
}

sub runs-dir(IO::Path $repo --> IO::Path) is export { $repo.add('.tako/runs') }

#| A run id is a plain folder name: no separators, no leading dot.
sub run-id-ok(Str $id --> Bool) is export {
    so $id.chars && !$id.starts-with('.') && !$id.contains(any('/', '\\', ':', "\0"))
}

#| The ids of every run folder that holds a `run.tako`.
sub run-ids(IO::Path $repo --> List) is export {
    my $dir = runs-dir($repo);
    return () unless $dir.d;
    $dir.dir.grep({ .d && .add('run.tako').f }).map(*.basename).sort.List
}

#| The template files, in lookup order: the `*.tako` files directly in the
#| repository's `.tako/`, then in `~/.tako/`, each sorted, then the shipped ones.
sub template-files(IO::Path :$repo!, :$home --> List) is export {
    my @dirs = $repo.add('.tako'), |($home.defined ?? $home.IO.add('.tako') !! ());
    # Installed resources cannot be listed, so the shipped ones are named;
    # with -Ilib there is no %?RESOURCES and the source tree is read.
    my @shipped = <solo quick bugfix feature spec analysis>.map(-> $name {
        my $installed = (try %?RESOURCES{"templates/$name.tako"}.IO);
        $installed && $installed.e ?? $installed
            !! $?FILE.IO.parent.parent.parent.add("resources/templates/$name.tako")
    });
    # An unreadable folder lists nothing: E13 reads every project's (§14.2).
    (|@dirs.grep(*.d).map({ |((try .dir(test => *.ends-with('.tako')).eager) // ()).grep(*.f).sort }),
     |@shipped).grep(*.f).List
}

#| A `*.tako` file in the repository's `.tako/` (not agents.tako) that
#| does not parse (api.md §16.1, ADR-017). It holds the names it claims —
#| its file name and every `pipeline NAME` line in it — so no template of
#| those names from ~/.tako or shipped with Tako runs in its place.
class Broken {
    has Str $.file;                     #= relative to the repository
    has Str $.problem;                  #= "line 5: …"
    has     $.line;                     #= Int, or Any when the file cannot be read
    has     @.names;
    has Str $.text;
}

#| Every template pipeline (a Template) and every broken project file (a
#| Broken), in lookup order: the repository's `.tako/`, then `~/.tako/`,
#| then the templates shipped with Tako (resources/templates/). The first
#| of a name wins; a Broken shadows its names in every later file.
sub template-lookup(IO::Path :$repo!, :$home --> List) is export {
    my $repo-dir = $repo.add('.tako').absolute ~ $*SPEC.dir-sep;
    my (@out, %shadow);
    for template-files(:$repo, :$home) -> $path {
        my $own = $path.absolute.starts-with($repo-dir) && $path.basename ne 'agents.tako';
        my $shown = $path.absolute.starts-with($repo.absolute)
            ?? $path.relative($repo).subst('\\', '/', :g) !! $path.absolute;
        my $text = try $path.slurp;
        without $text {
            next unless $own;
            my @names = claimed-names($path, '');
            %shadow{@names} = True xx *;
            @out.push: Broken.new(file => $shown, problem => "cannot read the file: {$!.message}", line => Any,
                                  :@names, text => '');
            next;
        }
        $text .= subst("\r\n", "\n", :g);
        my $parsed = parse-text($text, file => $shown, known => %());
        if $own && !$parsed.pipelines && !Tako::Grammar.parse($text) {
            my $p = $parsed.problems.first(*.check eq 'parse') // $parsed.problems.head;
            my @names = claimed-names($path, $text);
            %shadow{@names} = True xx *;
            @out.push: Broken.new(file => $shown, problem => ($p ?? $p.message !! 'the file does not parse.'),
                                  line => ($p andthen .line) // Any, :@names, :$text);
            next;
        }
        my %texts = declaration-texts($text);
        for $parsed.pipelines -> $p {
            next if %shadow{$p.name};
            @out.push: Template.new(file => $shown, pipeline => $p, text => %texts{$p.name} // '');
        }
    }
    @out.List
}

#| The names a broken file claims: its own, and each `pipeline NAME` line.
sub claimed-names(IO::Path $path, Str $text --> List) {
    (|$text.match(/^^ \h* 'pipeline' \h+ (<[a..z]> <[a..z0..9-]>*)/, :g).map(~*[0]),
     $path.basename.subst(/ '.tako' $ /, '')).grep(&is-name).unique.List
}

#| Every template pipeline, in lookup order (template-lookup), without the
#| broken files: a name a broken project file claims has no template.
sub templates(IO::Path :$repo!, :$home --> List) is export {
    template-lookup(:$repo, :$home).grep(Template).List
}

#| The broken project files (template-lookup).
sub broken-templates(IO::Path :$repo!, :$home --> List) is export {
    template-lookup(:$repo, :$home).grep(Broken).List
}

#| What `tako templates` shows of each template the lookup finds (the
#| first of a name): name, source (repository | home | shipped), file,
#| purpose (the `#` comment above it, on one line, without a leading
#| "name:"), parameters, its optional blocks (`{name, interactive}`), and
#| `problem`: null, or for a broken project file why it does not parse
#| (then no parameters and no optional blocks).
sub template-infos(IO::Path :$repo!, :$home --> List) is export {
    my $repo-dir = $repo.add('.tako').absolute ~ $*SPEC.dir-sep;
    my $home-dir = $home.defined ?? $home.IO.add('.tako').absolute ~ $*SPEC.dir-sep !! Nil;
    my (@out, %seen);
    for template-lookup(:$repo, :$home) -> $t {
        if $t ~~ Broken {
            for $t.names.grep({ !%seen{$_}++ }) -> $name {
                my $at = $t.text.match(/^^ \h* 'pipeline' \h+ $name <!before <[a..z0..9-]>>/);
                @out.push: %(
                    :$name, source => 'repository', file => $t.file,
                    purpose => ($at ?? purpose($t.text, $t.text.substr(0, $at.from).comb("\n").elems + 1, $name) !! ''),
                    parameters => [], optional => [], problem => $t.problem,
                );
            }
            next;
        }
        my $p = $t.pipeline;
        next if %seen{$p.name}++;
        my $path = $t.file.IO.is-absolute ?? $t.file.IO !! $repo.add($t.file);
        my $source = $path.absolute.starts-with($repo-dir) ?? 'repository'
                   !! $home-dir && $path.absolute.starts-with($home-dir) ?? 'home' !! 'shipped';
        @out.push: %(
            name => $p.name, :$source, file => $t.file,
            purpose => purpose((try $path.slurp) // '', $p.line, $p.name),
            parameters => $p.parameters.map({ %( name => .name, kind => .kind, default => .default // Any ) }).Array,
            optional => optional-blocks($p.blocks).Array,
            problem => Any,
        );
    }
    @out.List
}

#| The comment lines right above line `line` (blank lines between allowed),
#| joined into one line.
sub purpose(Str $text, Int $line, Str $name --> Str) {
    my @lines = $text.subst("\r\n", "\n", :g).lines;
    my $i = $line - 2;
    $i-- while $i >= 0 && !@lines[$i].trim;
    my @comment;
    while $i >= 0 && @lines[$i].trim.starts-with('#') {
        @comment.unshift: @lines[$i].trim.subst(/^ '#' '|'? \s*/, '');
        $i--;
    }
    @comment.join(' ').trim.subst(/^ "$name:" \s*/, '')
}

#| The optional blocks, `{name, interactive}` each (E15).
sub optional-blocks(@blocks --> List) {
    gather for @blocks -> $b {
        take %( name => $b.name, interactive => so($b ~~ Tako::Graph::Stage && $b.interactive) )
            if $b.optional && $b.name;
        .take for optional-blocks($b ~~ Tako::Graph::Loop | Tako::Graph::Parallel ?? $b.children !! ());
    }.List
}

#| The problems of a `.tako` or run file, checked as `serve` checks a run:
#| the same known agents and templates; a `start` whose pipeline is a
#| template also checks that template (lines as in its file).
sub check-text(Str $text, Str :$file!, IO::Path :$repo!, :$home, :$handles --> List) is export {
    my $known := known-contracts(:$repo, :$home, projects => ($handles // known-handles(serve => $repo, :$home)));
    my @templates = templates(:$repo, :$home);
    my $parsed = parse-text($text, :$file, :$known, library => @templates».pipeline);
    my @problems = $parsed.problems;
    if $parsed.ok {
        for $parsed.starts.grep({ !$parsed.pipeline(.pipeline) }) -> $start {
            my $t = @templates.first(*.pipeline.name eq $start.pipeline) // next;
            my $offset = $t.pipeline.line - 1;
            for parse-text($t.text, file => $t.file, :$known, library => @templates».pipeline,
                           skip => $start.skip».name).problems {
                @problems.push: Tako::Graph::Problem.new(
                    check => .check, file => .file, block => .block,
                    line => (.line.defined ?? .line + $offset !! Int),
                    message => .message.subst(/^ 'line ' (\d+)/, { "line {$0 + $offset}" }));
            }
        }
    }
    @problems.List
}

#| name => text of each `pipeline` declaration in a file, as written.
sub declaration-texts(Str $text --> Hash) {
    my $m = Tako::Grammar.parse($text) // return {};
    %( $m<declaration>.grep({ .Str.starts-with('pipeline') }).map({ ~.<name> => ~$_ }) )
}

#| Everything the API says about one run, or Nil when there is no such run.
#|   id, dir, file (run.tako relative to the repository), source, start
#|   (Tako::Graph::Start or Nil), pipeline (Tako::Graph::Pipeline or Nil),
#|   graph (api.md §4, or Nil), named (the template name its `start`
#|   names, read from the text when run.tako does not parse), problems (Problem data), contracts
#|   (performer -> {task, verdicts}), events, state (the fold).
#| `source`, when given, is read instead of run.tako (a candidate text).
#| With `new`, the run folder need not exist yet (E11 checks a run before
#| it writes it). `templates` and `known`, when given, are the project's
#| `templates` and `known-contracts`, read once for many runs (E1, E33).
sub load-run(IO::Path :$repo!, Str :$id!, :$home, Str :$source is copy, Bool :$new,
             :$templates, :$known is copy, :$handles --> Hash) is export {
    return Nil unless run-id-ok($id);
    my $dir = runs-dir($repo).add($id);
    return Nil unless $new || $dir.add('run.tako').f;
    my $file = ".tako/runs/$id/run.tako";
    $source //= (try $dir.add('run.tako').slurp) // '';
    $known //= known-contracts(:$repo, :$home, projects => ($handles // known-handles(serve => $repo, :$home)));
    my @templates = ($templates // templates(:$repo, :$home)).list;
    my $parsed = parse-text($source, :$file, :$known, library => @templates».pipeline);
    my @problems = $parsed.problems».data;
    my $start = $parsed.starts.head;
    my ($pipeline, $graph);
    if $start.defined {
        $pipeline = $parsed.pipeline($start.pipeline);
        if !$pipeline.defined && $parsed.ok {
            # A ready run follows its template: drawn from the template's file.
            with @templates.first(*.pipeline.name eq $start.pipeline) -> $t {
                my $tparsed = parse-text($t.text, file => $t.file, :$known,
                                         library => @templates».pipeline, skip => $start.skip».name);
                $pipeline = $tparsed.pipeline($start.pipeline);
                @problems.append: $tparsed.problems».data;
            }
        }
    }
    elsif $parsed.ok {
        @problems.push: { check => 'parse', :$file, line => Any, block => Any,
                          message => 'run.tako has no start: write "start PIPELINE { ... }".' };
    }
    $graph = $pipeline.data if $pipeline.defined;
    # The template name for E1/E2, also when run.tako does not parse.
    my $named = $start.defined ?? $start.pipeline
        !! ($source ~~ /^^ \h* 'start' \h+ (<-[\s{]>+)/ && is-name(~$0) ?? ~$0 !! Nil);

    my %contracts = run-contracts($known, $parsed, $pipeline, :$start, library => @templates».pipeline);

    my @events = read-events($dir.add('events.jsonl'));
    my %state = fold($graph // {}, @events);
    %( :$id, :$dir, :$file, :$source, :$start, :$pipeline, :$graph, :@problems, :$named,
       :%contracts, :@events, :%state )
}

#| ROW with its `resume` (api.md §42.6) from the run's fold `state` and
#| `events`; `repo` is the run's main folder. `cleanup` (cleanup-days) is
#| read once per listing.
sub with-resume(%row, %state, @events, IO::Path :$repo!, IO::Path :$home!, :%cleanup = cleanup-days(:$home) --> Hash) is export {
    %( |%row, resume => run-resume(%state, resume-target(%state, @events), :$repo, :$home, :%cleanup) // Any )
}

#| One line of E1.
sub run-summary(%run --> Hash) is export {
    my %s = %run<state>;
    my $ready = %s<run> eq 'ready';
    %( id       => %run<id>,
       pipeline => %s<pipeline> // %run<named> // Any,
       # api.md §27.3: the run's own name, null when none (the UI shows the id's).
       name     => %s<name> // Any,
       state    => %s<run>,
       waiting  => %s<waiting>.Array,
       waits    => %s<waits>.Array,
       started  => $ready ?? Any !! %s<started> // Any,
       updated  => $ready ?? Any !! %s<updated> // Any,
       # An imported run's cost is unknown (api.md §8), not 0.
       cost     => %s<imported> ?? Any !! (%s<cost> * 1_000_000).round / 1_000_000,
       problems => %run<problems>.elems,
       imported => %s<imported> // Any,
       # api.md §11: null for a run in the main tree.
       worktree => (%s<worktree> ?? %( branch => %s<worktree><branch>, state => %s<worktree><state>,
                                         files => %s<worktree><files>.Array ) !! Any),
       # api.md §19.12: one result per repository, home first (`project` null).
       worktrees => (%s<worktrees> // []).map({ %( project => .<project> // Any, branch => .<branch>,
                                                   state => .<state>, files => .<files>.Array ) }).Array,
       # api.md §23.4: null unless paused; then why.
       pause    => %s<pause> // Any,
       # api.md §17.1: null, or {at, by} for a run in History.
       archived => %s<archived> // Any,
       # api.md §26.7: the run's Linear ticket, null when none.
       ticket   => %s<ticket> // Any,
       # api.md §44.10: the schedule that started it, {id, when}; null when none.
       schedule => %s<schedule> // Any,
       # api.md §45.5: the account in use (the newest launch's, else the run's).
       account  => %s<account-in-use> // 'default',
       # api.md §42.6: the run's own status, null when none; `resume` is
       # filled in by the caller that knows the folders (with-resume).
       status   => %s<status> // Any,
       resume   => Any,
       # api.md §48.7: the level, null when none; open and done to-dos, null for an empty list.
       priority => (%s<priority> // {})<level> // Any,
       todos    => (%s<todos> ?? %( open => +%s<todos>.grep(!*<done>), done => +%s<todos>.grep(*<done>) ) !! Any),
       # api.md §19.7: the E13 ids of the other projects, by handle; [] without.
       projects => (%s<projects> // {}).sort(*.key).map({ project-id(.value) }).Array )
}

#| E1: the runs that need the user first (api.md §15.2: an open wait other
#| than a chat's "your turn", or a result to merge), then `ready` runs,
#| then the rest; within each, newest first (`updated`; a ready run by its
#| run.tako's time). Runs in History are left out (api.md §17.3); with
#| `archived`, only they are listed, `archived.at` newest first.
sub list-runs(IO::Path :$repo!, :$home, Bool :$archived --> List) is export {
    run-listing(:$repo, :$home, :$archived)<runs>.List
}

#| E1's answer: `runs` (as list-runs) and `archived`, how many runs are in
#| History; every run is folded once.
sub run-listing(IO::Path :$repo!, :$home, Bool :$archived, :$handles --> Hash) is export {
    my ($templates, $known) = templates(:$repo, :$home),
        known-contracts(:$repo, :$home, projects => ($handles // known-handles(serve => $repo, :$home)));
    my @all = run-ids($repo).map({ load-run(:$repo, id => $_, :$home, :$templates, :$known) }).grep(*.defined);
    my @history = @all.grep({ .<state><archived> });
    my $h = ($home // $*HOME).IO;
    my %cleanup = cleanup-days(home => $h);
    my &row = { with-resume(run-summary($_), .<state>, .<events>.list, :$repo, home => $h, :%cleanup) };
    if $archived {
        return %( runs => @history.sort({ -DateTime.new(.<state><archived><at>).posix })
                                  .map(&row).List,
                  archived => @history.elems );
    }
    my @runs = @all.grep({ !.<state><archived> });
    my &newest = { -(.<state><updated> ?? DateTime.new(.<state><updated>).posix
                                       !! .<dir>.add('run.tako').modified.Num) };
    my &group = {
        my %s = .<state>;
        needs-you(%s<run>, %s<waits>.list, %s<worktrees>, %s<pause>) ?? 0
            !! %s<run> eq 'ready' ?? 1 !! 2
    };
    %( runs => @runs.sort({ group($_), newest($_) }).map(&row).List, archived => @history.elems )
}

#| E15 `archived` (api.md §17.6): every `*.tako` file in `.tako/archive/`,
#| by `name` then `file`. `name` is the file's stem without its `.N` (where
#| Restore puts it); `purpose` as E15 reads it for that pipeline, else "".
sub archived-templates(IO::Path :$repo! --> List) is export {
    my $dir = $repo.add('.tako/archive');
    my @files = ((try $dir.dir(test => *.ends-with('.tako')).eager) // ()).grep(*.f);
    @files.map(-> $path {
        my $name = restore-stem($path.basename);
        my $text = ((try $path.slurp) // '').subst("\r\n", "\n", :g);
        my $at = $text.match(/^^ \h* 'pipeline' \h+ $name <!before <[a..z0..9-]>>/);
        %( :$name, file => ".tako/archive/{$path.basename}",
           purpose => $at ?? purpose($text, $text.substr(0, $at.from).comb("\n").elems + 1, $name) !! '' )
    }).sort({ .<name>, .<file> }).List
}

#| The stem an archived file is restored under: `review-fix.2.tako` and
#| `review-fix.tako` both give `review-fix` (api.md §17.5).
sub restore-stem(Str $file --> Str) is export {
    $file.subst(/ '.tako' $ /, '').subst(/ '.' \d+ $ /, '')
}

#| The text `run.tako` holds once the run starts (E4, ADR-007): as written,
#| plus the template pipeline it starts and every pipeline that one `use`s,
#| unless the file declares them itself.
sub frozen-text(%run, IO::Path :$repo!, :$home --> Str) is export {
    my $start = %run<start> // return %run<source>;
    my @templates = templates(:$repo, :$home);
    my $own = parse-text(%run<source>, known => %());
    my (@add, %seen);
    my @todo = $start.pipeline;
    while @todo {
        my $name = @todo.shift;
        next if %seen{$name}++;
        my $p = $own.pipeline($name);
        without $p {
            my $t = @templates.first(*.pipeline.name eq $name) // next;
            @add.push: $t;
            $p = $t.pipeline;
        }
        @todo.append: used-pipelines($p.blocks);
    }
    return %run<source> unless @add;
    %run<source>.trim-trailing ~ "\n\n"
        ~ @add.map({ "# Frozen at start from {.file}.\n{.text.trim}" }).join("\n\n") ~ "\n"
}

sub used-pipelines(@blocks --> List) {
    @blocks.map({
        when Tako::Graph::Use                     { .pipeline }
        when Tako::Graph::Loop | Tako::Graph::Parallel { |used-pipelines(.children) }
        default                                   { Empty }
    }).List
}

#| run.tako with its `start` rewritten for E4: the values the human gave
#| (`%given`, name => text) over the values written, and `@skip` (when
#| defined) in place of the written `skip`. A value is written as its
#| parameter's kind asks: `agent` as a name, `text` in quotes. Returns the
#| source unchanged when nothing differs, so the file stays as written.
sub start-text(%run, %given, $skip --> Str) is export {
    my $start = %run<start> // return %run<source>;
    my %kind = (%run<pipeline> ?? %run<pipeline>.parameters.map({ .name => .kind }) !! ());
    my @values = $start.values.map({ %( name => .name, value => .value, kind => .kind ) });
    my @order = |(%run<pipeline> ?? %run<pipeline>.parameters».name !! ()), |%given.keys.sort;
    for @order.unique.grep({ %given{$_}:exists }) -> $name {
        my $kind = do given %kind{$name} {
            when 'agent' { so(Tako::Grammar.parse(%given{$name}, :rule<agent-ref>)) ?? 'name' !! 'text' }
            when 'text'  { 'text' }
            default      { @values.first(*<name> eq $name)<kind> // 'text' }
        };
        with @values.first(*<name> eq $name) { .<value> = %given{$name}; .<kind> = $kind }
        else { @values.push: %( :$name, value => %given{$name}, :$kind ) }
    }
    my @skip = $skip.defined ?? $skip.list !! $start.skip».name;
    my $before = ($start.values.map({ "{.name}\0{.kind}\0{.value}" }), '|', $start.skip».name).flat.join("\0\0");
    my $after  = (@values.map({ "{.<name>}\0{.<kind>}\0{.<value>}" }), '|', @skip).flat.join("\0\0");
    return %run<source> if $before eq $after;
    my $width = max(4, |@values.map(*<name>.chars), (@skip ?? 4 !! 0));
    my @lines = @values.map({
        "  {.<name>.fmt("%-{$width}s")} " ~ (.<kind> eq 'name' ?? .<value> !! quoted(.<value>))
    });
    @lines.push: "  {'skip'.fmt("%-{$width}s")} {@skip.join(', ')}" if @skip;
    @lines.push: "  conductor {$start.conductor}" if $start.conductor ne 'tako';
    my $text = "start {$start.pipeline} \{\n{@lines.map(* ~ "\n").join}\}";
    my $source = %run<source>.subst("\r\n", "\n", :g);
    my $m = Tako::Grammar.parse($source) // return %run<source>;
    my $decl = $m<declaration>.first(*.Str.starts-with('start')) // return %run<source>;
    $source.substr(0, $decl.from) ~ $text ~ $source.substr($decl.to)
}

#| A plain name (syntax.md §2), as `skip` and agent values need.
sub is-name(Str $s --> Bool) is export { so Tako::Grammar.parse($s, :rule<name>) }

#| A text value on one line, with `\n` for each line break (syntax.md §2):
#| one-line text loses no indentation, so any text parses back unchanged.
#| `\r\n` becomes `\n`.
sub quoted(Str $s --> Str) is export {
    '"' ~ $s.subst('\\', '\\\\', :g).subst('"', '\\"', :g).subst("\r\n", "\n", :g).subst("\n", '\n', :g) ~ '"'
}
