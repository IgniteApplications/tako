#| Claude usage: the 5-hour and weekly windows (api.md §20, probe
#| docs/decisions/notes/usage-probe.md). Every `claude -p` stream carries a
#| `rate_limit_event` whose `rate_limit_info.unifiedWindows` holds both. The
#| numbers are account state, not run state: the newest reading goes to
#| `~/.tako/usage.json`, never to a run's log.
unit module Tako::Usage;

use JSON::Fast;

#| Where the readings of ACCOUNT live (api.md §45.5): `~/.tako` for
#| `default` (or none), `~/.tako/usage/<id>/` for any other. Each reading
#| is filed under the account Tako started the process with.
sub usage-root(IO::Path $home, $account? --> IO::Path) is export {
    ($account // 'default') eq 'default' ?? $home.add('.tako') !! $home.add(".tako/usage/$account")
}

sub usage-file(IO::Path $home, $account? --> IO::Path) is export { usage-root($home, $account).add('usage.json') }

#| Unix seconds as ISO 8601 with the local offset; Nil when not a number.
sub iso-of($seconds --> Str) {
    $seconds ~~ Real ?? DateTime.new($seconds.Int, timezone => $*TZ).Str !! Str
}

#| A `resets_at` of `/usage` (ISO 8601) or of a stream (Unix seconds) as
#| ISO 8601 with the local offset, whole seconds; Nil when neither.
sub local-iso($at --> Str) {
    return iso-of($at) if $at ~~ Real;
    return Str unless $at ~~ Str;
    ((try DateTime.new($at)) // return Str).in-timezone($*TZ).truncated-to('second').Str
}

#| The reading in a `/usage` reply's `assistant` line (api.md §31.1):
#| `usage_report.rate_limits.limits[]`, `session` as `five_hour`,
#| `weekly_all` as `seven_day`, `percent` / 100 with two decimals. Other
#| kinds are ignored. Nil when the line has neither window.
sub report-of($line, Str :$seen! --> Hash) {
    my $report = $line<usage_report>;
    return Hash unless $report ~~ Associative;
    my $limits = ($report<rate_limits> // {}) ~~ Associative ?? $report<rate_limits><limits> !! Any;
    return Hash unless $limits ~~ Positional;
    my %kind = session => 'five_hour', weekly_all => 'seven_day';
    my %u = seen_at => $seen, five_hour => Any, seven_day => Any;
    for $limits.list.grep(Associative) -> $l {
        my $k = %kind{$l<kind> // ''} // next;
        next unless $l<percent> ~~ Real && $l<percent> !~~ Bool;
        %u{$k} = %( used => ($l<percent> / 100).round(0.01), resets_at => local-iso($l<resets_at>) );
    }
    return Hash unless %u<five_hour> || %u<seven_day>;
    %u
}

#| The reading in one stream line: `{five_hour: {used, resets_at},
#| seven_day: {...}, seen_at}`, a window null when the line lacks it; Nil
#| when the line is neither a `rate_limit_event` with `unifiedWindows` nor
#| a `/usage` reply's `assistant` line with `usage_report` (api.md §31.1).
sub usage-of($line, Str :$seen = DateTime.now.truncated-to('second').Str --> Hash) is export {
    return Hash unless $line ~~ Associative;
    return report-of($line, :$seen) if ($line<type> // '') eq 'assistant';
    return Hash unless ($line<type> // '') eq 'rate_limit_event';
    my $info = $line<rate_limit_info>;
    my $windows = $info ~~ Associative ?? $info<unifiedWindows> !! Any;
    return Hash unless $windows ~~ Associative;
    my %u = seen_at => $seen;
    for <five_hour seven_day> -> $k {
        my $w = $windows{$k};
        %u{$k} = $w ~~ Associative && $w<utilization> ~~ Real
            ?? %( used => $w<utilization>, resets_at => iso-of($w<resetsAt>) )
            !! Any;
    }
    return Hash unless %u<five_hour> || %u<seven_day>;
    %u
}

#| Writes the reading of `line` (if it has one) to `~/.tako/usage.json`:
#| a temp file, then rename, so a reader never sees half a file. Returns
#| the reading, or Nil. A failed write is noted, never thrown: a stage
#| must not fail over a usage number. The reading is also appended to
#| `~/.tako/usage.jsonl` (api.md §23.2).
sub record-usage($line, IO::Path :$home!, :$account --> Hash) is export {
    my %u = usage-of($line) // return Hash;
    my $file = usage-file($home, $account);
    my $tmp = $file.parent.add("usage.json.{$*PID}-{(^1_000_000_000).pick}.tmp");
    {
        $file.parent.mkdir;
        $tmp.spurt(to-json(%u, :sorted-keys) ~ "\n");
        $tmp.rename($file);
        CATCH { default { try $tmp.unlink; note "Tako: cannot write {$file.Str}: {.message}" } }
    }
    append-history(%( at => %u<seen_at>, five_hour => %u<five_hour>, seven_day => %u<seven_day> ), :$home, :$account);
    %u
}

# --- The usage history (api.md §23.2) -------------------------------------------

sub history-file(IO::Path $home, $account? --> IO::Path) is export { usage-root($home, $account).add('usage.jsonl') }

#| Appends one line to `~/.tako/usage.jsonl`: open, write, close. Never
#| rewritten. A failed append is noted, never thrown.
sub append-history(%line, IO::Path :$home!, :$account --> Bool) {
    my $file = history-file($home, $account);
    {
        $file.parent.mkdir;
        my $fh = $file.open(:a);
        $fh.print(to-json(%line, :!pretty, :sorted-keys) ~ "\n");
        $fh.close;
        CATCH { default { note "Tako: cannot append to {$file.Str}: {.message}"; return False } }
    }
    True
}

#| Appends the cost line of one Tako call (a stage execution's call, a chat
#| turn, a usage refresh): `{at, cost}`. A call that cost nothing is left out.
sub record-cost($cost, IO::Path :$home!, :$account --> Bool) is export {
    return False unless $cost ~~ Real && $cost > 0;
    append-history(%( at => DateTime.now.truncated-to('second').Str,
                      cost => ($cost * 1_000_000).round / 1_000_000 ), :$home, :$account)
}

#| Every complete line of `~/.tako/usage.jsonl`, in order; () without one.
sub read-history(IO::Path :$home!, :$account --> List) is export {
    my $file = history-file($home, $account);
    return () unless $file.f;
    ((try $file.slurp(:enc<utf8-c8>)) // '').lines.map({ try from-json($_) }).grep(Associative).List
}

#| The middle value of a list of numbers (the mean of the two middle ones
#| for an even count); Nil for none.
sub median(@n) is export {
    return Nil unless @n;
    my @s = @n.sort;
    @s.elems %% 2 ?? (@s[@s/2 - 1] + @s[@s/2]) / 2 !! @s[@s.elems div 2]
}

#| `per_dollar` (api.md §23.1): how much of the 5-hour window one dollar of
#| Tako's calls uses, a fold over the history lines: the median of
#| `per-dollar-windows`. Nil when no window counts.
sub per-dollar(@lines --> Real) is export {
    median(per-dollar-windows(@lines)) // Real
}

#| The history lines grouped by `five_hour.resets_at`: the first and the
#| last reading of each window (`{i, used, seven}`, `seven` its
#| `seven_day` or Nil) and the keys, ordered by their last reading.
sub five-hour-windows(@lines --> List) {
    my (%first, %last, @order);
    for @lines.kv -> $i, $l {
        my $w = $l<five_hour>;
        next unless $w ~~ Associative && $w<used> ~~ Real && $w<resets_at> ~~ Str;
        my $k = $w<resets_at>;
        my %r = :$i, used => $w<used>, seven => ($l<seven_day> ~~ Associative ?? $l<seven_day> !! Nil);
        unless %first{$k}:exists { %first{$k} = %r; @order.push: $k }
        %last{$k} = %r;
    }
    (%first, %last, @order.sort({ %last{$_}<i> }).List)
}

#| The per-window values behind `per_dollar` (api.md §23.1, §43.3), oldest
#| first. Readings are grouped by `five_hour.resets_at` (one group per
#| window); per window, `delta` is the last reading's `used` minus the
#| first's and `cost` the cost lines after the first reading up to the
#| last. Windows with $1.00 or more and a delta of 0.03 or more count;
#| delta / cost of the newest 10 of them.
sub per-dollar-windows(@lines --> List) is export {
    my (%first, %last, @order) := five-hour-windows(@lines);
    my @cost = @lines.map({ $_<cost> ~~ Real ?? $_<cost> !! 0 });
    my @kept;
    for @order -> $k {
        my ($a, $b) = %first{$k}, %last{$k};
        my $delta = $b<used> - $a<used>;
        my $cost = [+] @cost[$a<i> ^.. $b<i>];
        # `used` has two decimals: 0.43 - 0.40 is 0.0299… in binary.
        @kept.push: $delta / $cost if $cost >= 1 && $delta >= 0.03 - 1e-9;
    }
    @kept.tail(10).List
}

#| `k` (api.md §43.3): weekly points per 5-hour point. Per 5-hour window
#| whose first and last readings share one `seven_day.resets_at`, Δ5 and
#| Δ7 are the last `used` minus the first; windows with Δ5 ≥ 0.10 count;
#| Σ Δ7 ÷ Σ Δ5 over the newest 20 of them. Nil when none counts.
sub week-factor(@lines --> Real) is export {
    my (%first, %last, @order) := five-hour-windows(@lines);
    my @kept;
    for @order -> $k {
        my ($a, $b) = %first{$k}, %last{$k};
        my ($sa, $sb) = $a<seven>, $b<seven>;
        next unless $sa && $sb && $sa<used> ~~ Real && $sb<used> ~~ Real
                 && ($sa<resets_at> // '') ~~ Str && ($sa<resets_at> // '') eq ($sb<resets_at> // " ");
        my $d5 = $b<used> - $a<used>;
        @kept.push: ($d5, $sb<used> - $sa<used>) if $d5 >= 0.10 - 1e-9;
    }
    my @newest = @kept.tail(20);
    my $d5 = [+] @newest.map(*[0]);
    $d5 > 0 ?? ([+] @newest.map(*[1])) / $d5 !! Real
}

#| The reading in `~/.tako/usage.json`, or Nil when there is none or it
#| cannot be read.
sub read-usage(IO::Path :$home!, :$account --> Hash) is export {
    my $file = usage-file($home, $account);
    return Hash unless $file.f;
    my $j = try from-json($file.slurp);
    $j ~~ Associative ?? $j.Hash !! Hash
}

#| The arguments of E35's free read (api.md §31.1): `/usage` as the prompt,
#| no model call, no session kept, no user settings or MCP servers.
sub usage-args(--> List) is export {
    ('-p', '/usage', '--output-format', 'stream-json', '--verbose',
     '--no-session-persistence', '--setting-sources', 'project,local', '--strict-mcp-config').List
}

#| The arguments of the fallback call (E35, api.md §20): the cheapest model, a trivial
#| prompt, no tools, no session kept, no user settings or MCP servers.
#| E53 (api.md §29.9) makes its one-shot call with these and its own prompt.
sub refresh-args(Str $prompt = 'Reply OK.' --> List) is export {
    ('-p', $prompt, '--output-format', 'stream-json', '--verbose',
     '--model', 'haiku', '--tools', '', '--no-session-persistence',
     '--setting-sources', 'project,local', '--strict-mcp-config').List
}

# --- The pace of the week (api.md §32) -------------------------------------------

our @WEEKDAYS is export = <mon tue wed thu fri sat sun>;

#| The pace of the weekly window (api.md §32.3), a pure function of the
#| newest reading, the working days and the clock: `{allowed, per_day,
#| next}`, or Nil when the reading has no `seven_day.resets_at` or it is
#| already past (a stale reading). The week runs from `resets_at` − 7 days
#| (real instants) to `resets_at`; `allowed` is the share of its working
#| hours (whole local calendar days of `days`, cut to the week) that lie
#| before the end of today, two decimals, at most 1. `next` is when
#| `allowed` next rises: the next working day's 00:00, or the week's end.
sub pace($reading, @days, DateTime $now --> Hash) is export {
    return Hash unless $reading ~~ Associative && $reading<seven_day> ~~ Associative;
    my $at = (try DateTime.new($reading<seven_day><resets_at> // '')) // return Hash;
    my $tz = $now.timezone;
    my $end = $at.posix;
    return Hash unless $end > $now.posix;
    my $start = $end - 7 * 86400;
    my %on = @days.grep(* ∈ @WEEKDAYS).map({ $_ => True });
    return Hash unless %on;
    my sub midnight(Date $d --> Int) { DateTime.new($d.year, $d.month, $d.day, 0, 0, 0, timezone => $tz).posix }
    my sub working(Date $d --> Bool) { so %on{@WEEKDAYS[$d.day-of-week - 1]} }
    my sub overlap($a, $b, $c, $d) { max(0, min($b, $d) - max($a, $c)) }
    my $tonight = min($end, midnight($now.Date.succ));
    my ($work, $done) = 0, 0;
    loop (my $d = DateTime.new($start, timezone => $tz).Date; midnight($d) < $end; $d .= succ) {
        next unless working($d);
        my ($from, $to) = midnight($d), midnight($d.succ);
        $work += overlap($from, $to, $start, $end);
        $done += overlap($from, $to, $start, $tonight);
    }
    return Hash unless $work;
    my $next = $end;
    loop (my $n = $now.Date.succ; midnight($n) < $end; $n .= succ) {
        if working($n) { $next = midnight($n); last }
    }
    %( allowed => min(1, ($done / $work).round(0.01)),
       per_day => (1 / %on.elems).round(0.01),
       next    => DateTime.new($next, timezone => $tz).Str )
}

#| Whether reading `u` is ahead of its pace (api.md §32.3 step 4): the
#| week's `used` is above 0 and `allowed` or more. A week at 0% is never
#| ahead, so `allowed` 0 (the weekend before the first working day) holds
#| nothing back.
sub pace-ahead($u, $pace --> Bool) is export {
    return False unless $pace ~~ Associative && $u ~~ Associative && $u<seven_day> ~~ Associative;
    my $used = $u<seven_day><used>;
    $used ~~ Real && $used > 0 && $used >= $pace<allowed> - 1e-9
}

#| "The week is at 82%; the daily budget allows 31% by tonight." (api.md §32.5).
sub ahead-words($u, $pace --> Str) is export {
    "The week is at {(($u<seven_day><used> // 0) * 100).round}%; "
        ~ "the daily budget allows {($pace<allowed> * 100).round}% by tonight."
}

#| When a daily-budget pause resumes by itself (api.md §32.5): the pace's
#| `next` plus one minute, ISO 8601 with its offset.
sub pace-resumes($pace --> Str) is export { DateTime.new($pace<next>).later(:1minute).Str }

#| A moment in words, weekday and local time in `now`'s zone: "Tue 00:01".
sub when-words(Str $at, DateTime $now --> Str) is export {
    my $t = ((try DateTime.new($at)) // return $at).in-timezone($now.timezone);
    "{@WEEKDAYS[$t.day-of-week - 1].tc} {sprintf('%02d:%02d', $t.hour, $t.minute)}"
}

# --- The daily budget setting (api.md §32.2) ---------------------------------------

sub daily-budget-file(IO::Path $home --> IO::Path) is export { $home.add('.tako/daily-budget.json') }

#| The default: Mon–Fri, warning only (api.md §32.9 #1, #3).
sub daily-budget-default(--> Hash) is export { %( days => [<mon tue wed thu fri>], mode => 'warn' ) }

#| Why `b` is no daily budget (E55: `days` and `mode`, both required), or Nil.
sub daily-budget-problem($b --> Str) is export {
    my $days = $b ~~ Associative ?? $b<days> !! Any;
    return 'days: pick at least one of mon, tue, wed, thu, fri, sat, sun.'
        unless $days ~~ Positional && $days.elems && !$days.list.first({ $_ !~~ Str || $_ ∉ @WEEKDAYS }, :k).defined;
    return 'mode: one of warn, pause, off.'
        unless ($b<mode> // Any) ~~ Str && $b<mode> ∈ <warn pause off>;
    Nil
}

#| `{days, mode}` with the days in week order, each once.
sub daily-budget-of($b --> Hash) {
    my $given = $b<days>.list.Set;
    %( days => @WEEKDAYS.grep(* ∈ $given).Array, mode => $b<mode> )
}

#| `~/.tako/daily-budget.json` as read, or Any when missing or not JSON.
sub daily-budget-json(IO::Path $home) is export {
    my $file = daily-budget-file($home);
    $file.f ?? (try from-json($file.slurp)) !! Any
}

#| The setting in `~/.tako/daily-budget.json`: `{days, mode}`; the default
#| when the file is missing, unreadable or not a daily budget. The top
#| level is `default`'s; another ACCOUNT reads `accounts.<id>` (api.md
#| §45.6) and gets the default setting when it has no entry. JSON: the
#| file as `daily-budget-json` read it (E33 passes its memo, api.md §46.2).
sub read-daily-budget(IO::Path :$home!, :$account, :$json = daily-budget-json($home) --> Hash) is export {
    my $j = $json;
    if ($account // 'default') ne 'default' {
        $j = $j ~~ Associative && $j<accounts> ~~ Associative ?? $j<accounts>{$account} !! Any;
    }
    ($j ~~ Associative && !daily-budget-problem($j)) ?? daily-budget-of($j) !! daily-budget-default()
}

#| E55: writes the setting (checked first by `daily-budget-problem`) with
#| `saved`, a temp file then rename; returns `{days, mode}`. Dies when the
#| file cannot be written. `default`'s goes to the top level, another
#| ACCOUNT's to `accounts.<id>`; the rest of the file is kept.
sub save-daily-budget($b, IO::Path :$home!, :$account, Str :$saved = DateTime.now.truncated-to('second').Str --> Hash) is export {
    my %b = daily-budget-of($b);
    my $file = daily-budget-file($home);
    my $old = $file.f ?? (try from-json($file.slurp)) !! Any;
    my %others = $old ~~ Associative && $old<accounts> ~~ Associative ?? $old<accounts>.Hash !! %();
    my %top = $old ~~ Associative && !daily-budget-problem($old) ?? %( |daily-budget-of($old), saved => $old<saved> // $saved ) !! %();
    if ($account // 'default') eq 'default' { %top = %( |%b, :$saved ) }
    else { %others{$account} = %( |%b, :$saved ) }
    my %all = %top;
    %all<accounts> = %others if %others;
    my $tmp = $file.parent.add("daily-budget.json.{$*PID}-{(^1_000_000_000).pick}.tmp");
    $file.parent.mkdir;
    {
        $tmp.spurt(to-json(%all, :sorted-keys) ~ "\n");
        $tmp.rename($file);
        CATCH { default { try $tmp.unlink; .rethrow } }
    }
    %b
}
