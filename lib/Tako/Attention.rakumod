#| The run memo behind E33 `GET /api/all-runs` (docs/api.md §18.1-18.2,
#| ADR-019): every project's live runs, read cheaply enough to poll every
#| 5 s. It replaced E29 `GET /api/attention` (§15.3, ADR-016), whose memos
#| it took over.
#|
#| Two memos in memory (§15.4), each a fold that a stat proves current:
#| the facts of each run, keyed by the path of its `events.jsonl` and
#| thrown away when its size or modified time differs; and the project
#| list, thrown away when the modified time of `~/.claude/projects/` or of
#| `~/.tako/projects.json` differs (E13 also replaces it). Neither is
#| written to disk; after a restart both refill on the first call. E33's
#| `usage` (§20) is a third: `~/.tako/usage.json`, read again when its size
#| or modified time differs; `file-memo` does the same, changed time
#| included, for E33's schedules (§46.2). Only
#| `holders` serves a POST: the busy check of api.md §19.5.
unit class Tako::Attention;

use Tako::EventLog;
use Tako::State;
use Tako::Projects;
use Tako::Runs;
use Tako::Parse;
use Tako::Usage;
use Tako::Statuses;
use Tako::Claude;

has $.serve;                        #= the `--repo` folder, or Nil
has IO::Path $.home is required;    #= where ~/.tako and ~/.claude live
has Lock $!lock = Lock.new;
has $!stamp;                        # {at, text} of the list held (see `stamp`)
has @!projects;                     # {id, name, path} in E13's order
has %!runs;                         # path of events.jsonl -> {size, modified, facts}
has atomicint $!tickets = 0;        # one per `stamp`: a later read wins
has atomicint $.folds = 0;          #= logs read and folded so far (tests)
has atomicint $.listings = 0;       #= project lists built so far (tests)
has %!usage;                        # account id -> {size, modified, usage} of its usage.json
has atomicint $.usage-reads = 0;    #= times usage.json was read (tests)
has %!files;                        # absolute path -> {size, modified, value} (`file-memo`)
has atomicint $.file-reads = 0;     #= times `file-memo` read a file (tests)

#| Taken before a list is read: `text`, the modified times the list
#| depends on; `at`, a ticket, so a read that started earlier never
#| replaces one that started later (an E13 racing an E33).
method stamp(--> Hash) {
    %( at => ++⚛$!tickets,
       text => ($!home.add('.claude/projects'), projects-file($!home)).map({
           my $m = try .modified;
           $m.defined ?? $m.Rat.Str !! 'none'
       }).join("\0") )
}

#| E13 replaces the list: `@list` as E13 listed it, read after `stamp`.
method keep-projects(@list, %stamp) {
    my @brief = @list.map({ %( id => .<id>, name => .<name>, path => .<path>.Str ) });
    $!lock.protect: {
        return if $!stamp && $!stamp<at> > %stamp<at>;
        @!projects = @brief; $!stamp = %stamp
    }
}

#| The project list: from the memo while the stamp holds, else read again.
method projects(--> List) {
    my $stamp = self.stamp;
    $!lock.protect: { return @!projects.List if $!stamp && $!stamp<text> eq $stamp<text> }
    my @list = list-projects(:$!serve, :$!home, :brief);
    $!listings⚛++;
    self.keep-projects(@list, $stamp);
    $!lock.protect: { @!projects.List }
}

#| The facts of one run from its events, folded without a graph (a
#| block's wait comes from its own events, State.rakumod `waits`): E1's
#| row (Runs.rakumod `run-summary`) without `id` and `waiting`, with
#| `problems` null (not checked, api.md §18.1).
sub run-facts(@events --> Hash) is export {
    my %state = fold({}, @events);
    my %row = run-summary(%( id => Any, :%state, named => Any, problems => [] ));
    %row<id waiting>:delete;
    %row<problems> = Any;
    # api.md §42.6: what `resume` needs, kept for each call (never served).
    %row<resume-of> = %( state => %state<status worktrees projects>:p.Hash, target => resume-target(%state, @events) );
    %row
}

#| A memo row as served: `resume` from one stat of its transcript (api.md §42.6).
sub served(%facts, Str $id, IO::Path $repo, IO::Path $home, %cleanup --> Hash) {
    my %row = :$id, |%facts;
    my %of = %row<resume-of>:delete;
    %row<resume> = run-resume(%of<state>, %of<target>, :$repo, :$home, :%cleanup) // Any;
    %row
}

#| The run folders of one project, in id order, each `{dir, facts}`:
#| `facts` from the memo, folded again only when the stat of its
#| `events.jsonl` differs; Nil for a folder with no log (a ready run, never
#| read here). Nil when `.tako/runs/` cannot be listed. Call under the
#| lock; `%seen` collects the memo entries still in use.
method !scan(IO::Path $repo, %seen) {
    my @dirs = (try runs-dir($repo).dir.eager) // return Nil;
    my @out;
    for @dirs.sort(*.basename) -> $dir {
        next unless run-id-ok($dir.basename);
        my $log = $dir.add('events.jsonl');
        my $size = try $log.s;
        without $size { @out.push: %( :$dir, facts => Nil ); next }
        my $modified = (try $log.modified) // next;
        my $key = $log.absolute;
        my $entry = %!runs{$key};
        unless $entry && $entry<size> == $size && $entry<modified> == $modified {
            # Stat first, then read: a line added between the two is
            # read now and changes the stat, so the next call folds again.
            $entry = %( :$size, :$modified, facts => run-facts(read-events($log)) );
            $!folds⚛++;
        }
        %seen{$key} = $entry;
        @out.push: %( :$dir, facts => $entry<facts> );
    }
    @out.List
}

#| The runs of one project that may hold its main tree now (api.md §11.2,
#| §19.5): a log whose fold is not `finished`, `stopped` or `ready`, and no
#| worktree. From the memo, so the busy check of a POST loads only these,
#| not every run in History. Other projects' memo entries are kept.
method live-ids(IO::Path $repo --> List) {
    $!lock.protect: {
        my %seen;
        my @runs = (self!scan($repo, %seen) // ()).list;
        %!runs{%seen.keys} = %seen.values;
        @runs.grep({ .<facts> && .<facts><state> ∉ <finished stopped ready> && !.<facts><worktrees> })
             .map(*<dir>.basename).List
    }
}

#| Every started run of one project as `{id, facts}`, from the memo
#| (api.md §44.4, §44.5: a schedule's runs and its skip rule). Other
#| projects' memo entries are kept.
method started-runs(IO::Path $repo --> List) {
    $!lock.protect: {
        my %seen;
        my @runs = (self!scan($repo, %seen) // ()).list;
        %!runs{%seen.keys} = %seen.values;
        @runs.grep({ .<facts> && .<facts><state> ne 'ready' })
             .map({ %( id => .<dir>.basename, facts => .<facts> ) }).List
    }
}

#| E34: the runs of one project whose fold is `running`, `waiting` or `paused`, by
#| id, from the memo. Other projects' memo entries are kept.
method busy-ids(IO::Path $repo --> List) {
    $!lock.protect: {
        my %seen;
        my @runs = (self!scan($repo, %seen) // ()).list;
        %!runs{%seen.keys} = %seen.values;
        @runs.grep({ .<facts> && .<facts><state> eq any <running waiting paused> }).map(*<dir>.basename).List
    }
}

#| The started runs of every project whose `run-started.projects` names the
#| project with E13 id `id` (api.md §19.5), each `{project: {id, name,
#| path}, id}`. The caller judges from the run's own log whether its turn
#| works now.
method holders(Str $id --> List) {
    my @projects = self.projects;
    $!lock.protect: {
        my (%seen, @out);
        for @projects -> %p {
            for (self!scan(%p<path>.IO, %seen) // ()).list -> %r {
                @out.push: %( project => %p, id => %r<dir>.basename )
                    if %r<facts> && $id ∈ (%r<facts><projects> // []).list;
            }
        }
        %!runs = %seen;
        @out.List
    }
}

#| E33's `usage` (api.md §20): the reading in `~/.tako/usage.json`, or
#| Nil. Read again only when the file's size or modified time differs.
#| ACCOUNT's reading (api.md §45.5), `default` when none is given.
method usage(Str $account = 'default') {
    my $file = usage-file($!home, $account);
    my ($size, $modified) = (try $file.s), (try $file.modified);
    return Nil without $modified;
    $!lock.protect: {
        my $u = %!usage{$account};
        return $u<usage> if $u && $u<size> == $size && $u<modified> == $modified;
        %!usage{$account} = %( :$size, :$modified, usage => read-usage(:$!home, :$account) );
        $!usage-reads⚛++;
        %!usage{$account}<usage>
    }
}

#| What `read` makes of `file`, read again only when the file's size,
#| modified or changed time differs (api.md §46.2: schedules.json and the
#| schedule log); read every time while the file is absent. Stat first,
#| then read. The changed time catches what leaves size and modified time
#| alone: a chmod (an unreadable file made readable again, or the other
#| way), a copy that keeps the old modified time.
method file-memo(IO::Path $file, &read) {
    my ($size, $modified, $changed) = (try $file.s), (try $file.modified), (try $file.changed);
    return read() without $modified;
    $!lock.protect: {
        my $m = %!files{$file.absolute};
        return $m<value> if $m && $m<size> == $size && $m<modified> == $modified && $m<changed> == $changed;
        my $value = read();
        $!file-reads⚛++;
        %!files{$file.absolute} = %( :$size, :$modified, :$changed, :$value );
        $value
    }
}

#| E33's answer (api.md §18.1): `{projects: [{id, name, path, history:
#| {runs, pipelines}, runs: [E1 rows without waiting]}]}`. Every project
#| with a `.tako/`, in E13's order. A started run's row comes from the memo
#| (`problems` null); a ready run is loaded and checked as E1 does, on every
#| call. Rows in E1's order: needs you, then ready, then the rest, newest
#| first. A project whose folder or `.tako/runs/` cannot be read is left out.
method all-runs(--> Hash) {
    my @projects = self.projects;
    my %cleanup = cleanup-days(home => $!home);
    $!lock.protect: {
        my (%seen, @out);
        for @projects -> %p {
            my $repo = %p<path>.IO;
            # No `.tako/runs/` yet: no runs, but History may hold pipelines.
            my @runs = self!scan($repo, %seen) // do {
                next if $repo.add('.tako/runs').e || !$repo.add('.tako').d;
                ()
            };
            my ($history, @rows) = 0;
            # Read once per call for all its ready runs, not once per run.
            my ($templates, $known);
            for @runs -> %r {
                my $id = %r<dir>.basename;
                with %r<facts> -> %f {
                    if %f<archived> { $history++ if %r<dir>.add('run.tako').f; next }
                    unless %f<state> eq 'ready' {
                        next unless %r<dir>.add('run.tako').f;
                        @rows.push: %( row => served(%f, $id, $repo, $!home, %cleanup),
                                       group => needs-you(%f<state>, %f<waits>.list, %f<worktrees>, %f<pause>) ?? 0 !! 2,
                                       newest => -DateTime.new(%f<updated>).posix );
                        next;
                    }
                }
                # A ready run (no log, or only events of @NOT-A-START; the fold decides).
                $templates //= templates(:$repo, :$!home);
                $known //= known-contracts(:$repo, :$!home, projects => handle-paths(@projects));
                my %run = load-run(:$repo, :$id, :$!home, :$templates, :$known) // next;
                my %row = with-resume(run-summary(%run), %run<state>, %run<events>.list, :$repo, :$!home, :%cleanup);
                %row<waiting>:delete;
                my $updated = %run<state><updated>;
                @rows.push: %( :%row, group => 1,
                               newest => -($updated ?? DateTime.new($updated).posix
                                                    !! %r<dir>.add('run.tako').modified.Num) );
            }
            my $pipelines = ((try $repo.add('.tako/archive').dir(test => *.ends-with('.tako')).eager) // ()).elems;
            @out.push: %( id => %p<id>, name => %p<name>, path => %p<path>,
                          history => %( runs => $history, :$pipelines ),
                          runs => @rows.sort({ .<group>, .<newest> }).map(*<row>).Array );
        }
        %!runs = %seen;
        %( projects => @out )
    }
}
