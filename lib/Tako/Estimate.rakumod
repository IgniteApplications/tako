#| E38, the usage estimate (docs/api.md §23.1, §23.3, ADR-023): a rough
#| range in dollars and in share of the 5-hour window for a run of a
#| template, computed from every project's logs and `~/.tako/usage.jsonl` on
#| each request and stored nowhere. The facts of each log and `per_dollar`
#| are memos in memory, each proved current by the file's size and modified
#| time, as E33's (Attention.rakumod); a restart refills them.
unit class Tako::Estimate;

use Tako::EventLog;
use Tako::Runs;
use Tako::Usage;

has IO::Path $.home is required;    #= where ~/.tako lives
has Lock $!lock = Lock.new;
has %!runs;                         # path of events.jsonl -> {size, modified, facts}
has %!history;                      # account id -> {size, modified, per-dollar} of its usage.jsonl
has $!projects;                     # {stamp, paths}: E13's list, hidden projects included
has atomicint $.folds = 0;          #= logs read and folded so far (tests)

#| Per stage execution without history to go by (api.md §23.1).
my constant GUESS-LOW  = 0.5;
my constant GUESS-HIGH = 2.0;

# --- Pure parts -------------------------------------------------------------------

#| What one run's log tells the estimate: `pipeline` (run-started's),
#| `projects` (handle -> path, §19.2), `samples` (one per finished stage
#| execution: `performer` of its block-started, `cost` of its block-finished
#| plus its chat turns'), `started` (every block id started) and `rounds`
#| (loop id -> its `loop-round`s). An imported run has no samples (its cost
#| is unknown, §8); an execution without block-finished is none.
sub estimate-facts(@events --> Hash) is export {
    my %f = pipeline => Any, projects => {}, samples => [], started => [], rounds => {};
    my (%performer, %cost, @done, %done);
    my $imported = False;
    for @events -> %e {
        my $k = "{%e<block> // ''}\0{%e<exec> // 0}";
        given %e<type> {
            when 'run-started' {
                %f<pipeline> = %e<pipeline>;
                %f<projects> = %e<projects>.Hash if %e<projects> ~~ Associative;
                $imported = so %e<imported>;
            }
            when 'block-started' {
                %f<started>.push: %e<block>;
                %performer{$k} = %e<performer> if %e<performer> ~~ Str && %e<performer>.chars;
            }
            when 'block-waiting' {
                %cost{$k} += %e<cost> // 0 if (%e<reason> // '') eq 'turn';
            }
            when 'block-finished' {
                next unless %performer{$k}:exists;
                %cost{$k} += %e<cost> // 0;
                @done.push: $k unless %done{$k}++;
            }
            when 'loop-round' { %f<rounds>{%e<block>}++ }
        }
    }
    %f<samples> = @done.map({ %( performer => %performer{$_}, cost => %cost{$_} // 0 ) }).Array
        unless $imported;
    %f<started> = %f<started>.unique.Array;
    %f
}

#| The 80th percentile, nearest rank.
sub p80(@n) {
    my @s = @n.sort;
    @s[(0.8 * @s.elems).ceiling - 1]
}

sub cents($x) { ($x * 100).round / 100 }

#| A performer as the log names it: `name`, `handle/name`, a skill, or an
#| agent parameter's value (else its default); '' when unresolved.
sub performer-of(%node, %values --> Str) {
    my %perf = %node<performer> // {};
    return %values{%perf<name>} // '' if (%perf<kind> // '') eq 'parameter';
    with %perf<project> { "$_/%perf<name>" } else { %perf<name> // '' }
}

#| `name` split into the project it belongs to and its bare name: `h/name`
#| is in the project `h` names (`handles`: handle -> path), else in `here`.
sub place(Str $name, Str $here, %handles --> List) {
    return ($here, $name) if $name.starts-with('/') || !$name.contains('/');
    my ($h, $bare) = $name.split('/', 2);
    my $path = %handles{$h};
    ($path ~~ Str ?? $path !! "\0$h", $bare)
}

sub ids-in(%node --> List) {
    (%node<children> // []).map({ (.<id>, |ids-in($_)) }).flat.List
}

#| E38's answer (api.md §23.3) for `graph` (a template's stage graph),
#| `parameters` (the body's, over the graph's defaults) and `skipped`.
#| `runs`: every run of every project as `{path, facts}` (estimate-facts);
#| `here`: this project's path; `handles`: handle -> path; `per-dollar` as
#| Tako::Usage computes it (Nil: unknown yet); `template`: the template's name;
#| `defaults`: performer -> `{model, effort}`, what the agent file or the
#| fallback gives (api.md §24.1 rows 4 and 5); each stage row carries them.
#| `account` (api.md §45.6): the run's account; `stage-accounts`: block id
#| -> the account a `stages` choice gives it; each stage row carries its
#| account. `five_hour` and `per_dollar` count the stages on the run's
#| account (with `per-dollar`, its factor); `other_accounts` the others,
#| each with its factor from `per-dollar-of`.
sub estimate(%graph, :%parameters, :@skipped, :@runs, Str :$here!, :%handles,
             :$per-dollar, Str :$template!, :&defaults, Str :$account = 'default',
             :%stage-accounts, :&per-dollar-of --> Hash) is export {
    my %values = |(%graph<parameters> // []).grep({ .<default>.defined }).map({ .<name> => .<default> }),
                 |%parameters;
    # The samples, by project and bare name, by bare name, and all of them.
    my (%by, %named, @every);
    for @runs -> %r {
        my %projects = %r<facts><projects> // {};
        for %r<facts><samples>.list -> %s {
            my ($path, $bare) = place(%s<performer>, %r<path>, %projects);
            %by{$path}{$bare}.push: %s<cost>;
            %named{$bare}.push: %s<cost>;
            @every.push: %s<cost>;
        }
    }
    my sub cost-of(Str $performer --> Hash) {
        if $performer.chars {
            my ($path, $bare) = place($performer, $here, %handles);
            for ('project', (%by{$path} // {}){$bare} // []), ('all', %named{$bare} // []) -> ($from, @c) {
                return %( low => median(@c), high => p80(@c), :$from ) if @c >= 3;
            }
        }
        return %( low => median(@every), high => p80(@every), from => 'guess' ) if @every >= 3;
        %( low => GUESS-LOW, high => GUESS-HIGH, from => 'guess' )
    }
    my @mine = @runs.grep({ ($_<facts><pipeline> // '') eq $template });
    my (@stages, @loops, %sums, @order);
    my ($low, $high) = 0, 0;
    my sub walk(@nodes, $ml, $mh, Bool $maybe) {
        for @nodes -> %n {
            next if %n<id> ∈ @skipped || (%n<name>.defined && %n<name> ∈ @skipped);
            my $m = $maybe || so %n<when>;
            given %n<kind> {
                when 'loop' {
                    my @inside = ids-in(%n);
                    my @r = @mine.grep({ $_<facts><started>.first(* ∈ @inside).defined })
                                 .map({ 1 + ($_<facts><rounds>{%n<id>} // 0) });
                    my ($lo, $hi) = @r >= 3 ?? (median(@r), p80(@r)) !! (1, 2);
                    ($lo, $hi) = min($lo, %n<max>), min($hi, %n<max>);
                    @loops.push: %( block => %n<id>, low => $lo, high => $hi, max => %n<max>, runs => @r.elems );
                    walk(%n<children> // [], $ml * $lo, $mh * $hi, $m);
                }
                when 'parallel' | 'use' { walk(%n<children> // [], $ml, $mh, $m) }
                when 'stage' {
                    my $performer = performer-of(%n, %values);
                    my %c = cost-of($performer);
                    my %d = &defaults ?? defaults($performer) !! {};
                    my $on = %stage-accounts{%n<id>} // $account;
                    @stages.push: %( block => %n<id>, performer => $performer || Any,
                                     model => %d<model> // Any, effort => %d<effort> // Any,
                                     low => cents(%c<low>), high => cents(%c<high>),
                                     from => %c<from>, chat => so %n<interactive>, account => $on );
                    my $sum := %sums{$on} //= do { @order.push: $on; %( low => 0, high => 0 ) };
                    $low  += $ml * %c<low> unless $m;
                    $high += $mh * %c<high>;
                    $sum<low>  += $ml * %c<low> unless $m;
                    $sum<high> += $mh * %c<high>;
                }
            }
        }
    }
    walk(%graph<blocks> // [], 1, 1, False);
    my $guesses = @stages.grep(*<from> eq 'guess').elems;
    my sub five($l, $h, $pd) {
        $pd.defined ?? %( low  => min(1, floor($l * $pd * 100 + 1e-9) / 100),
                          high => min(1, ceiling($h * $pd * 100 - 1e-9) / 100) ) !! Any
    }
    my sub factor($pd) { $pd.defined ?? ($pd * 10_000).round / 10_000 !! Any }
    my %mine = %sums{$account} // %( low => 0, high => 0 );
    # Without other accounts the run's share is the whole run, as before §45.
    %mine = %( :$low, :$high ) if %sums.keys.grep(* ne $account) == 0;
    my @other = @order.grep(* ne $account).map(-> $a {
        my $pd = &per-dollar-of ?? per-dollar-of($a) !! Any;
        %( account => $a, cost => %( low => cents(%sums{$a}<low>), high => cents(%sums{$a}<high>) ),
           five_hour => five(%sums{$a}<low>, %sums{$a}<high>, $pd), per_dollar => factor($pd) )
    });
    %( cost => %( low => cents($low), high => cents($high) ),
       five_hour => five(%mine<low>, %mine<high>, $per-dollar),
       per_dollar => factor($per-dollar),
       basis => !$guesses ?? 'history' !! $guesses == @stages ?? 'guess' !! 'partly-guess',
       stages => @stages, loops => @loops, account => $account, other_accounts => @other.Array )
}

# --- The memos ----------------------------------------------------------------------

#| The project paths to read: from the memo while `stamp` (the modified
#| times the list depends on, Attention's `stamp<text>`) holds, else `&list`.
method projects(Str $stamp, &list --> List) {
    $!lock.protect: { return $!projects<paths>.List if $!projects && $!projects<stamp> eq $stamp }
    my @paths = list().map(*<path>.Str);
    $!lock.protect: { $!projects = %( :$stamp, :@paths ) }
    @paths.List
}

#| Every run of the projects at `paths` as `{path, facts}`; a log is folded
#| again only when its size or modified time differs.
method runs(@paths --> List) {
    $!lock.protect: {
        my (%seen, @out);
        for @paths -> $path {
            for (try runs-dir($path.IO).dir.eager) // () -> $dir {
                next unless run-id-ok($dir.basename);
                my $log = $dir.add('events.jsonl');
                my $size = (try $log.s) // next;
                my $modified = (try $log.modified) // next;
                my $key = $log.absolute;
                my $entry = %!runs{$key};
                unless $entry && $entry<size> == $size && $entry<modified> == $modified {
                    $entry = %( :$size, :$modified, facts => estimate-facts(read-events($log)) );
                    $!folds⚛++;
                }
                %seen{$key} = $entry;
                @out.push: %( :$path, facts => $entry<facts> );
            }
        }
        %!runs = %seen;
        @out.List
    }
}

#| `per_dollar` of ACCOUNT from its `usage.jsonl` (api.md §45.5), folded
#| again only when the file's size or modified time differs; Nil without
#| a kept window.
method per-dollar(Str $account = 'default') {
    my $file = history-file($!home, $account);
    my ($size, $modified) = (try $file.s), (try $file.modified);
    return Nil without $modified;
    $!lock.protect: {
        my $h = %!history{$account};
        return $h<value> if $h && $h<size> == $size && $h<modified> == $modified;
        my $value = per-dollar(read-history(:$!home, :$account));
        %!history{$account} = %( :$size, :$modified, value => $value.defined ?? $value !! Nil );
        %!history{$account}<value>
    }
}
