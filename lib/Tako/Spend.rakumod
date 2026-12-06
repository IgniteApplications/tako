#| E74, Tako's spend per project and per agent (docs/api.md §43, ADR-042):
#| a fold over every project's run logs, each costed event split by agent
#| from its execution's stream file, as dollars and as an estimated share
#| of the weekly window. Nothing is written. The facts of each log, the
#| segments of each stream file, `~/.tako/usage.jsonl` and
#| `~/.tako/usage.json` are memos in memory, each proved current by the
#| file's size and modified time (as Tako::Estimate); a restart refills
#| them. A stream file is read only when one of its costed events falls in
#| the asked range, and a grown one only from after its last `result` line.
unit class Tako::Spend;

use JSON::Fast;
use Tako::EventLog;
use Tako::Runs;
use Tako::Usage;
use Tako::Claude;
use Tako::Projects;

has IO::Path $.home is required;    #= where ~/.tako lives
has Lock $!lock = Lock.new;
has %!runs;                         # path of events.jsonl -> {size, modified, facts}
has %!streams;                      # path of a stream file -> {size, modified, offset, state, segments}
has %!history;                      # account id -> {size, modified, facts} of its usage.jsonl
has %!reading;                      # account id -> {size, modified, value} of its usage.json
has atomicint $.reads = 0;          #= files read so far (tests)
has atomicint $.stream-bytes = 0;   #= bytes of stream files read so far (tests)

our @RANGES is export = <week today 30d all>;

constant WEEK = 7 * 86400;

# --- Pure parts -------------------------------------------------------------------

sub posix-of($time --> Int) {
    $time ~~ Str ?? ((try DateTime.new($time).posix) // Int) !! Int
}

#| What one run's log tells E74 (api.md §43.1): `imported`, `first` (the
#| earliest event's instant, Unix seconds) and `zone` (its own offset, which
#| a later daylight-saving change does not alter), `times` (an imported run's event
#| instants; its cost is unknown, §8) and `execs` (none for an imported run), every
#| execution with a costed event in log order: `{block, exec, events}`,
#| each event `{at, cost, performer, account}` (`block-finished` and
#| `turn` waits with a cost above 0; the performer of the execution's
#| `block-started`; api.md §45.6: the account of its `block-started`, a
#| chat turn's of its turn-starting event, else the run's, else `default`).
sub spend-facts(@events --> Hash) is export {
    my (%performer, %execs, @order, @times, $first, $zone, %account);
    my $run-account = 'default';
    my $imported = False;
    for @events -> %e {
        my $at = posix-of(%e<time>) // next;
        @times.push: $at;
        ($first, $zone) = $at, DateTime.new(%e<time>).timezone unless $first.defined && $first <= $at;
        my $k = "{%e<block> // ''}\0{%e<exec> // 0}";
        given %e<type> {
            when 'run-started'   {
                $imported = so %e<imported>;
                $run-account = %e<account><id> if %e<account> ~~ Associative && %e<account><id> ~~ Str;
            }
            when 'block-started' {
                %performer{$k} = %e<performer> if %e<performer> ~~ Str && %e<performer>.chars;
                %account{$k} = %e<account> // $run-account;
            }
            when 'block-continued' { %account{$k} = %e<account> if %e<account> ~~ Str && (%e<turn>:exists) }
            when 'block-finished' | 'block-waiting' {
                next if %e<type> eq 'block-waiting' && (%e<reason> // '') ne 'turn';
                next unless %e<cost> ~~ Real && %e<cost> > 0;
                @order.push: $k unless %execs{$k}:exists;
                %execs{$k} //= %( block => %e<block> // '', exec => %e<exec> // 0, events => [] );
                %execs{$k}<events>.push: %( :$at, cost => %e<cost>, performer => %performer{$k} // 'unknown',
                                             account => %account{$k} // $run-account );
            }
        }
    }
    %( :$imported, :$first, :$zone, times => ($imported ?? @times.List !! ()),
       execs => ($imported ?? [] !! @order.map({ %execs{$_} }).Array) )
}

#| The range NAME (api.md §43.4) at NOW: `{name, from, to, end}` in Unix
#| seconds. `week` starts at the newest reading's `seven_day.resets_at`,
#| moved on by whole weeks while it lies in the past, minus 7 days (now −
#| 7 days with no reading); `end` is that week's end (`week` only). `all`
#| starts at FIRST, the first event (now without one), and keeps ZONE, that
#| event's own offset, to show it in.
sub spend-range(Str $name, DateTime $now, :$reading, :$first, :$zone --> Hash) is export {
    my $to = $now.posix;
    given $name {
        when 'week' {
            my $at = $reading ~~ Associative && $reading<seven_day> ~~ Associative
                ?? posix-of($reading<seven_day><resets_at>) !! Int;
            return %( :$name, from => $to - WEEK, :$to, end => Int ) without $at;
            my $end = $at;
            $end += WEEK while $end <= $to;
            %( :$name, from => $end - WEEK, :$to, :$end )
        }
        when 'today' { %( :$name, from => DateTime.new($now.year, $now.month, $now.day, 0, 0, 0, timezone => $now.timezone).posix, :$to ) }
        when '30d'   { %( :$name, from => $to - 30 * 86400, :$to ) }
        when 'all'   { %( :$name, from => $first // $to, :$to, |(:$zone with $first) ) }
    }
}

#| The p-th percentile of N, nearest rank.
sub rank(@n, Real $p) {
    my @s = @n.sort;
    @s[max(0, ($p * @s.elems).ceiling - 1)]
}

sub cents($x) { ($x * 100).round / 100 }
sub mills($x) { $x.defined ?? ($x * 1000).round / 1000 !! Any }

#| `factor` of E74 (api.md §43.3) from the history lines: `per_dollar_week`
#| (`per_dollar` × `k`, unrounded), `windows` and `spread`.
sub spend-factor(@lines --> Hash) is export {
    my @w = per-dollar-windows(@lines);
    my $pd = median(@w);
    my $k = week-factor(@lines);
    my $low = @w >= 2 ?? rank(@w, 0.2) !! Any;
    %( per_dollar_week => ($pd.defined && $k.defined ?? $pd * $k !! Any),
       windows => @w.elems,
       spread => ($low && $low > 0 ?? (rank(@w, 0.8) / $low * 100).round / 100 !! Any) )
}

#| The stretch of SEGMENTS (a stream file's, each closed by a `result`)
#| that each of EVENTS covers (api.md §43.2): up to the `result` where the
#| running cost reaches the sum of the costs so far (to $0.000001); all of
#| them when none does.
sub stretches(@events, @segments --> List) is export {
    my ($start, $sum) = 0, 0;
    @events.map({
        $sum += .<cost>;
        my $end = ($start ..^ @segments.elems).first({ abs(@segments[$_]<running> - $sum) <= 1e-6 + 1e-12 });
        my $from = $start;
        $start = $end + 1 if $end.defined;
        $end.defined ?? @segments[$from .. $end].List !! @segments.List
    }).List
}

#| E74's answer (api.md §43.6). `range` as spend-range gives it; `runs`:
#| `{project, name, dir, facts}` per run; `segments`: a stream file's
#| segments, or Nil when it is missing (only called for executions in
#| range); `factor` as spend-factor; `reading`: the newest reading.
#| `account` (api.md §45.6): only events on that account count; `factor`
#| and `reading` are its own.
sub spend-answer(%range, :@runs, :&segments!, :%factor, :$reading, :$tz = $*TZ, Str :$account = 'default' --> Hash) is export {
    my ($from, $to) = %range<from>, %range<to>;
    my &on = -> %e { (%e<account> // 'default') eq $account };
    my &in = -> $at { $from <= $at < $to };
    my (%projects, %imported, %unsplit);
    for @runs -> %r {
        my %f = %r<facts>;
        if %f<imported> {
            %imported{%r<dir>.Str} = True if %f<times>.first(&in).defined;
            next;
        }
        for %f<execs>.list -> %x {
            my @events = %x<events>.list.grep(&on);
            next unless @events.first({ in(.<at>) });
            my $file = %r<dir>.add("blocks/{%x<block>.subst('/', '--', :g)}.{%x<exec>}.stream.jsonl");
            my $segs = segments($file);
            my @stretch = $segs.defined ?? stretches(@events, $segs.list) !! ();
            my $p = %projects{%r<project>} //= %( name => %r<name>, cost => 0, runs => {}, agents => {} );
            my sub row(Str $name) { $p<agents>{$name} //= %( stage => 0, subagent => 0, uses => 0 ) }
            row(@events.first({ in(.<at>) })<performer>)<uses>++;
            $p<runs>{%r<dir>.Str} = True;
            for @events.kv -> $i, %e {
                next unless in(%e<at>);
                my %s = $segs.defined ?? stretch-spend(@stretch[$i].list) !! %( unsplit => True );
                my $sum = %s<unsplit> ?? 0 !! %s<main> + [+] %s<subagents>.values;
                if %s<unsplit> || $sum <= 0 {
                    %unsplit{"{%r<dir>}\0{%x<block>}\0{%x<exec>}"} = True;
                    row(%e<performer>)<stage> += %e<cost>;
                }
                else {
                    row(%e<performer>)<stage> += %e<cost> * %s<main> / $sum;
                    row($_.key)<subagent> += %e<cost> * $_.value / $sum for %s<subagents>.pairs;
                    row($_.key)<uses> += $_.value for %s<uses>.pairs;
                }
                $p<cost> += %e<cost>;
            }
        }
    }
    my $pdw = %factor<per_dollar_week>;
    my &share = -> $c { $pdw.defined ?? mills($c * $pdw) !! Any };
    my @projects = %projects.sort({ -.value<cost>, .value<name> }).map({
        my %p = .value;
        %( project => .key, name => %p<name>, cost => cents(%p<cost>), share => share(%p<cost>),
           runs => %p<runs>.elems,
           agents => %p<agents>.map({
               my $cost = .value<stage> + .value<subagent>;
               %( agent => .key, cost => cents($cost), share => share($cost), uses => .value<uses>,
                  stage => cents(.value<stage>), subagent => cents(.value<subagent>), sort => $cost )
           }).sort({ -.<sort>, .<agent> }).map({ .<sort>:delete; $_ }).Array )
    }).Array;
    my $total = [+] %projects.values.map(*<cost>);
    my $tako-share = $pdw.defined ?? $total * $pdw !! Any;
    my $window = Any;
    if %range<name> eq 'week' && %range<end>.defined && $reading ~~ Associative && $reading<seven_day> ~~ Associative
            && (posix-of($reading<seven_day><resets_at>) // -1) == %range<end> && $reading<seven_day><used> ~~ Real {
        $window = %( used => $reading<seven_day><used>, seen_at => $reading<seen_at> // $reading<at> // Any );
    }
    my $outside = Any;
    if $window && $tako-share.defined {
        my $left = $window<used> - $tako-share;
        $outside = $left < -1e-9 ?? %( share => Any, why => 'above' ) !! %( share => mills(max(0, $left)) );
    }
    my &iso = -> $s { DateTime.new($s, timezone => $tz).Str };
    # Rakudo knows one offset, now's; a September `from` in December would
    # show it. `all` starts at an event, whose log time holds its own.
    %( range => %( name => %range<name>, from => (%range<zone>.defined ?? DateTime.new($from, timezone => %range<zone>).Str !! iso($from)), to => iso($to) ),
       factor => %( per_dollar_week => ($pdw.defined ?? ($pdw * 1_000_000).round / 1_000_000 !! Any),
                    windows => %factor<windows> // 0, spread => %factor<spread> ),
       tako => %( cost => cents($total), share => mills($tako-share) ),
       :$window, :$outside, :@projects,
       gaps => %( imported => %imported.elems, unsplit => %unsplit.elems ), :$account )
}

# --- The memos ----------------------------------------------------------------------

#| E74 for the range NAME at NOW over the projects at PATHS, on ACCOUNT.
method spend(Str $name, @paths, DateTime :$now = DateTime.now, Str :$account = 'default' --> Hash) {
    $!lock.protect: {
        my @runs = self!runs(@paths);
        my %h = self!history($account);
        my $reading = self!reading($account) // %h<last>;
        my $first = @runs.map(*<facts>).grep(*<first>.defined).min(*<first>);
        my %range = spend-range($name, $now, :$reading, |%(first => $first<first>, zone => $first<zone> if $first ~~ Associative));
        spend-answer(%range, :@runs, segments => { self!segments($_) }, factor => %h<factor>,
                     :$reading, tz => $now.timezone, :$account)
    }
}

#| Every run of the projects at PATHS as `{project, name, dir, facts}`; a
#| log is folded again only when its size or modified time differs.
method !runs(@paths --> List) {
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
                $entry = %( :$size, :$modified, facts => spend-facts(read-events($log)) );
                $!reads⚛++;
            }
            %seen{$key} = $entry;
            @out.push: %( project => project-id($path), name => $path.IO.basename, :$dir, facts => $entry<facts> );
        }
    }
    %!runs = %seen;
    @out.List
}

#| The factor and the newest reading of ACCOUNT's `usage.jsonl`.
method !history(Str $account --> Hash) {
    my $file = history-file($!home, $account);
    my ($size, $modified) = (try $file.s), (try $file.modified);
    return %( factor => spend-factor(()), last => Any ) without $modified;
    my $h = %!history{$account};
    return $h<facts> if $h && $h<size> == $size && $h<modified> == $modified;
    my @lines = read-history(:$!home, :$account);
    $!reads⚛++;
    my $last = @lines.reverse.first({ .<seven_day> ~~ Associative && .<seven_day><resets_at>.defined });
    %!history{$account} = %( :$size, :$modified, facts => %( factor => spend-factor(@lines), last => $last ) );
    %!history{$account}<facts>
}

#| The reading in ACCOUNT's `usage.json`, or Nil.
method !reading(Str $account) {
    my $file = usage-file($!home, $account);
    my ($size, $modified) = (try $file.s), (try $file.modified);
    return Nil without $modified;
    my $r = %!reading{$account};
    return $r<value> if $r && $r<size> == $size && $r<modified> == $modified;
    my $value = read-usage(:$!home, :$account);
    $!reads⚛++;
    %!reading{$account} = %( :$size, :$modified, :$value );
    $value
}

#| The segments of the stream file FILE (spend-feed), or Nil when it is
#| missing. A grown file is read from after its last `result` line; the
#| lines after the last `result` are read again next time.
method !segments(IO::Path $file) {
    my $size = (try $file.s) // return Nil;
    my $modified = (try $file.modified) // return Nil;
    my $key = $file.absolute;
    my $entry = %!streams{$key};
    return $entry<segments> if $entry && $entry<size> == $size && $entry<modified> == $modified;
    $entry = %( offset => 0, state => spend-state(), segments => [] )
        unless $entry && $size >= $entry<offset>;
    my $fh = $file.open(:bin);
    $fh.seek($entry<offset>, SeekFromBeginning);
    my $buf = $fh.read($size - $entry<offset>);
    $fh.close;
    $!reads⚛++;
    $!stream-bytes ⚛+= $buf.elems;
    # line, end, line, end, …, a line not ended yet (or ''). "\r\n" is one
    # grapheme, so a CRLF file (a Windows checkout) needs it named.
    my @parts = $buf.decode('utf8-c8').split(("\r\n", "\n"), :v);
    my @lines = (^(@parts.elems div 2)).map({ @parts[2 * $_] });
    my @parsed = @lines.map({ (try from-json($_)) // Any });
    my $last = @parsed.first({ $_ ~~ Associative && ($_<type> // '') eq 'result' }, :end, :k);
    if $last.defined {
        for @parsed[0 .. $last] -> $line {
            $entry<segments>.push: $_ with spend-feed($entry<state>, $line);
        }
        $entry<offset> += [+] @parts[0 .. 2 * $last + 1].map(*.encode('utf8-c8').bytes);
    }
    $entry<size> = $size;
    $entry<modified> = $modified;
    %!streams{$key} = $entry;
    $entry<segments>
}
