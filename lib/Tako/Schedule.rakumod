#| Scheduled pipeline runs (docs/api.md §44, ADR-043): `~/.tako/schedules.json`,
#| the LaunchAgent of each schedule that is on, the next fire time, the skip
#| rule "last run still open", the schedule log of skips and failures, the
#| history fold, and `tako fire`, the thin client a LaunchAgent runs.
#| Every outside program (`launchctl`, `caffeinate`, the `serve` command) and
#| every folder (`agents`, `home`) is passed in, as in Tako::App, so tests run
#| against a stub launchctl in scratch folders.
unit module Tako::Schedule;
use JSON::Fast;
use NativeCall;
use Tako::App;
use Tako::State;

our constant LABEL-PREFIX = 'local.tako.schedule.';
our constant FIRE-LOG-MAX = 5 * 1024 * 1024;

# --- The file ------------------------------------------------------------------------

sub schedules-file(IO() $home --> IO::Path) is export { $home.add('.tako/schedules.json') }
sub schedule-log-file(IO() $home --> IO::Path) is export { $home.add('.tako/schedule-log.jsonl') }
sub fire-log-file(IO() $home --> IO::Path) is export { $home.add('.tako/fire.log') }

#| Every schedule in `~/.tako/schedules.json` (§44.1), in file order; ()
#| when there is no file. Dies with "<path>: <what is wrong>; fix or delete
#| it first." when the file cannot be read, does not parse, is no plain file
#| (a FIFO is never opened), an entry is no object, an entry's `id` is not
#| one `schedule-id` could make (`../x`, a slash), or an entry's `project`,
#| `pipeline` or `time` is no string: E75 to E79 answer 409 with it, E33
#| shows it as `schedules_error`, and the file is never replaced.
sub read-schedules(IO() :$home! --> List) is export {
    my $file = schedules-file($home);
    return () unless $file.e;
    die "{$file.absolute} is not a file; fix or delete it first." unless $file.f;
    my $bytes = try $file.slurp(:bin);
    die "{$file.absolute} cannot be read; fix or delete it first." without $bytes;
    my $j = try from-json($bytes.decode);
    die "{$file.absolute} is not valid JSON; fix or delete it first."
        unless $j ~~ Associative && ($j<schedules> // []) ~~ Positional;
    with ($j<schedules> // []).first({ $_ !~~ Associative }, :k) {
        die "{$file.absolute}: schedule {$_ + 1} is not an object; fix or delete it first.";
    }
    with ($j<schedules> // []).first({ !schedule-id-ok(.<id>) }) {
        die "{$file.absolute}: the schedule id {(.<id> // Any).raku} is not a schedule id (a-z, 0-9 and -); "
          ~ "fix or delete it first.";
    }
    for ($j<schedules> // []).kv -> $n, %s {
        with <project pipeline time>.first({ %s{$_} !~~ Str }) {
            die "{$file.absolute}: schedule {$n + 1} has no $_; fix or delete it first.";
        }
    }
    ($j<schedules> // []).map(*.Hash).List
}

#| An id as `schedule-id` makes one: a-z, 0-9 and `-` only, so it is
#| safe in a file name (`plist-path`) and a URL.
sub schedule-id-ok($id --> Bool) is export { so $id ~~ Str && $id ~~ /^ <[a..z0..9-]>+ $/ }

#| Writes `schedules` (temp file, then rename, as rules.json).
sub write-schedules(@schedules, IO() :$home! --> Nil) is export {
    my $file = schedules-file($home);
    $file.parent.mkdir;
    my $tmp = $file.parent.add(".{$file.basename}.{$*PID}-{(^1_000_000).pick}.tmp");
    $tmp.spurt(to-json({ version => 1, schedules => @schedules.Array }, :sorted-keys) ~ "\n");
    $tmp.rename($file);
    CATCH { default { try $tmp.unlink if $tmp && $tmp.e; .rethrow } }
}

#| `<project name>-<pipeline>-<hhmm>`, lower-case, other characters `-`;
#| `-2`, `-3` when `taken` has it (§44.1).
sub schedule-id(Str $project-name, Str $pipeline, Str $time, @taken --> Str) is export {
    my $base = "$project-name-$pipeline-{$time.subst(':', '')}".lc.subst(/<-[a..z0..9-]>/, '-', :g);
    my %taken = @taken.map({ $_ => True });
    return $base unless %taken{$base};
    (2..*).map({ "$base-$_" }).first({ !%taken{$_} })
}

sub days-problem($days --> Str) is export {
    $days ~~ Str && $days eq any(<weekdays daily>) ?? Nil !! 'days: weekdays or daily.'
}

sub time-problem($time --> Str) is export {
    $time ~~ Str && $time ~~ /^ [ <[01]> \d | 2 <[0..3]> ] ':' <[0..5]> \d $/ ?? Nil !! 'time: HH:MM, 24-hour, like 07:00.'
}

#| "weekdays 07:00" or "every day 07:30" (the app's day words): the schedule's `when`, frozen in `run-started.schedule`.
sub schedule-when(%s --> Str) is export { "{%s<days> eq 'daily' ?? 'every day' !! %s<days>} %s<time>" }

#| The blocks a schedule starts switched off besides its own `skipped`:
#| the optional interactive stages, as `tako run` (§44.4).
sub interactive-optionals(@blocks --> List) is export {
    gather for @blocks {
        take .<id> if .<optional> && .<interactive>;
        .take for interactive-optionals((.<children> // ()).list);
    }.List
}

# --- The next fire ---------------------------------------------------------------------

class TM is repr('CStruct') {
    has int32 $.sec; has int32 $.min; has int32 $.hour; has int32 $.mday; has int32 $.mon;
    has int32 $.year; has int32 $.wday; has int32 $.yday; has int32 $.isdst;
    has long $.gmtoff; has Pointer $.zone;
}
sub localtime_r(CArray[int64], TM --> Pointer) is native { * }

#| The local offset in seconds at the POSIX time `epoch`, from the system's
#| time zone (TZ, as the process started); on Windows the offset of now.
sub local-offset(Int $epoch --> Int) is export {
    return $*TZ if $*DISTRO.is-win;
    my $t = CArray[int64].new($epoch);
    my $tm = TM.new;
    localtime_r($t, $tm);
    $tm.gmtoff
}

#| The instants the local clock shows `date` `hh:mm`, earliest first, as
#| DateTimes with their offset: two in the autumn overlap, else one. A time
#| in the spring gap is taken with the offset before it (03:30 for 02:30).
#| The offsets tried are those a day before and after, east or west of UTC.
sub local-at(Date $date, Int $hour, Int $minute --> List) is export {
    my $wall = DateTime.new(:$date, :$hour, :$minute, timezone => 0).posix;
    my @off = (local-offset($wall - 86400), local-offset($wall + 86400)).unique;
    my @at = @off.grep({ local-offset($wall - $_) == $_ }) || @off.head;
    @at.map({ DateTime.new($wall - $_, timezone => $_) }).sort(*.Instant).List
}

#| §44.6 `next`: the first local instant after `now` that matches the
#| schedule's `days` and `time`; Nil when it is off.
sub next-fire(%s, $now = now --> DateTime) is export {
    return Nil unless %s<on>;
    my $at = $now.Instant;
    my $epoch = $at.to-posix[0].floor;
    my $today = DateTime.new($epoch, timezone => local-offset($epoch)).Date;
    my ($h, $m) = %s<time>.split(':')».Int;
    for ^9 -> $d {
        my $day = $today + $d;
        next if %s<days> eq 'weekdays' && $day.day-of-week > 5;
        .return for local-at($day, $h, $m).grep(*.Instant > $at);
    }
    Nil
}

# --- The LaunchAgent ------------------------------------------------------------------

sub schedule-label(Str $id --> Str) is export { LABEL-PREFIX ~ $id }
sub plist-path(IO() $agents, Str $id --> IO::Path) is export {
    die "Not a schedule id: {$id.raku}" unless schedule-id-ok($id);
    $agents.add(schedule-label($id) ~ '.plist')
}

sub xml(Str() $v --> Str) { $v.subst('&', '&amp;', :g).subst('<', '&lt;', :g).subst('>', '&gt;', :g) }

#| The variables of `env` a LaunchAgent records (§44.2): the list of
#| Tako::App, only those set.
sub recorded-env(%env --> List) is export {
    recorded-names(%env).grep({ (%env{$_} // '') ne '' }).map({ $_ => %env{$_} }).List
}

#| The plist text of schedule `s` (§44.2).
sub plist-text(%s, IO() :$checkout!, IO() :$home!, :%env!, Int :$port! --> Str) is export {
    my $log = xml($home.add('.tako/fire.log'));
    my sub xs(Str() $v) { "<string>{xml($v)}</string>" }
    my sub xi(Int $v) { "<integer>{$v}</integer>" }
    my ($h, $m) = %s<time>.split(':')».Int;
    my @when = %s<days> eq 'weekdays'
        ?? (1..5).map({ "<dict><key>Weekday</key>{xi($_)}<key>Hour</key>{xi($h)}<key>Minute</key>{xi($m)}</dict>" })
        !! ("<dict><key>Hour</key>{xi($h)}<key>Minute</key>{xi($m)}</dict>",);
    my @env = recorded-env(%env).map({ "    <key>{xml(.key)}</key>{xs(.value)}" });
    join "\n",
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
        '<plist version="1.0"><dict>',
        "  <key>Label</key>{xs(schedule-label(%s<id>))}",
        '  <key>ProgramArguments</key><array>',
        "    {xs('/usr/bin/env')}{xs('raku')}{xs('-I' ~ $checkout.add('lib'))}",
        "    {xs($checkout.add('bin/tako'))}{xs('fire')}",
        "    {xs(%s<id>)}{xs('--port')}{xs($port)}</array>",
        |(@env ?? ('  <key>EnvironmentVariables</key><dict>', |@env.head(*-1), @env.tail ~ '</dict>')
               !! ('  <key>EnvironmentVariables</key><dict></dict>',)),
        "  <key>WorkingDirectory</key>{xs($home)}",
        '  <key>StartCalendarInterval</key><array>',
        |@when.map({ "    $_" }),
        '  </array>',
        '  <key>RunAtLoad</key><false/>',
        '  <key>ProcessType</key><string>Standard</string>',
        '  <key>AbandonProcessGroup</key><true/>',
        "  <key>StandardOutPath</key><string>{$log}</string>",
        "  <key>StandardErrorPath</key><string>{$log}</string>",
        "</dict></plist>\n"
}

#| The launchctl command: TAKO_LAUNCHCTL (words) when set, else /bin/launchctl.
sub launchctl-command(--> List) is export { (%*ENV<TAKO_LAUNCHCTL> || '/bin/launchctl').words.List }

my $uid;
#| The user id for `gui/<uid>` (`id -u`); '0' where there is none.
sub user-id(--> Str) is export {
    $uid //= (try {
        my $p = run 'id', '-u', :out, :err;
        my $o = $p.out.slurp(:close).trim; $p.err.slurp(:close);
        $o ~~ /^ \d+ $/ ?? $o !! Nil
    }) // '0'
}

#| Runs launchctl with `args`: Nil when it exits 0, else its error text.
sub launchctl(@launchctl, *@args --> Str) {
    my $p = try run |@launchctl, |@args, :out, :err;
    return "cannot run {@launchctl.head}: {$!.message}" without $p;
    $p.out.slurp(:close);
    my $err = $p.err.slurp(:close).trim;
    $p.exitcode == 0 ?? Nil !! ($err.subst(/^ :i 'bootstrap failed: '/, '') || "exit {$p.exitcode}")
}

#| §44.2 Load: writes the plist into `agents`, boots out a job of that
#| label (its error ignored), then bootstraps the file. A plist that cannot
#| be written gives `installed` False with `error` too. `installed` False
#| with `error` when bootstrap fails; the plist is removed then, so
#| `installed` (the file exists) tells the truth.
sub install-schedule(%s, IO() :$agents!, IO() :$home!, IO() :$checkout!, :%env!, Int :$port!,
                     :@launchctl = launchctl-command(), Str :$uid = user-id() --> Hash) is export {
    my $file = plist-path($agents, %s<id>);
    unless try { $agents.mkdir; $file.spurt(plist-text(%s, :$checkout, :$home, :%env, :$port)); True } {
        return %( installed => False, error => "Cannot write {$file.absolute}: {$!.message}" );
    }
    launchctl(@launchctl, 'bootout', "gui/$uid/{schedule-label(%s<id>)}");
    with launchctl(@launchctl, 'bootstrap', "gui/$uid", ~$file) {
        try $file.unlink;
        return %( installed => False, error => "launchctl bootstrap: $_" );
    }
    %( installed => True )
}

#| §44.8: boots out the schedule's job (an error ignored), then removes its plist.
sub remove-schedule-agent(Str $id, IO() :$agents!, :@launchctl = launchctl-command(), Str :$uid = user-id()) is export {
    launchctl(@launchctl, 'bootout', "gui/$uid/{schedule-label($id)}");
    my $file = plist-path($agents, $id);
    $file.unlink if $file.e;
}

#| `tako schedule uninstall` (§44.2): boots out and removes every
#| `local.tako.schedule.*.plist` in `agents`, leaves every other file, and
#| sets every schedule `on: false`. Returns the files removed.
sub uninstall-schedules(IO() :$agents!, IO() :$home!, :@launchctl = launchctl-command(),
                        Str :$uid = user-id() --> List) is export {
    my @gone = ((try $agents.dir.eager) // ())
        .grep({ .basename.starts-with(LABEL-PREFIX) && .basename.ends-with('.plist') && .f }).sort;
    for @gone -> $f {
        launchctl(@launchctl, 'bootout', "gui/$uid/{$f.basename.subst(/ '.plist' $ /, '')}");
        $f.unlink;
    }
    my @s = read-schedules(:$home);
    write-schedules(@s.map({ %( |$_, on => False ) }), :$home) if @s.first(*<on>);
    @gone.List
}

# --- The skip rule and the history -------------------------------------------------------

#| §44.4 "last run still open", from a run's facts (§15.1, an E1 row): its
#| state is running or paused, or it has any wait (a chat's turn too), or a
#| worktree is open or committed with files. A run in History never is.
sub run-open(%facts --> Bool) is export {
    return False if %facts<archived>;
    return True if (%facts<state> // '') eq any <running paused>;
    return True if (%facts<waits> // []).elems;
    my @w = (%facts<worktrees> // []).list || (%facts<worktree> ?? (%facts<worktree>,) !! ());
    so @w.first({ (.<state> // '') eq 'open' || ((.<state> // '') eq 'committed' && (.<files> // []).elems) })
}

#| Appends one line to `~/.tako/schedule-log.jsonl` (§44.5): `time` now,
#| then `entry` (schedule, outcome, why, run, error). Flushed and closed.
sub log-schedule(%entry, IO() :$home!, Str :$time = DateTime.now.truncated-to('second').Str) is export {
    my $file = schedule-log-file($home);
    $file.parent.mkdir;
    my $fh = $file.open(:a);
    $fh.print(to-json(%( :$time, |%entry ), :!pretty, :sorted-keys) ~ "\n");
    $fh.close;
}

#| Every line of the schedule log that parses, in file order.
sub read-schedule-log(IO() :$home! --> List) is export {
    my $file = schedule-log-file($home);
    return () unless $file.f;
    $file.lines.map({ (try from-json($_)) // Empty }).grep(Associative).List
}

#| §44.5: a schedule's history, newest first. `runs`: `{id, facts}` of
#| the project's runs whose `run-started.schedule.id` is this one, each a
#| `fired` entry at its start; `lines`: the schedule log's lines for it.
sub schedule-history(@runs, @lines --> List) is export {
    my @e = |@runs.map({ %( time => .<facts><started>, outcome => 'fired', run => .<id> ) }),
            |@lines.map({ %( .<time outcome why run error>:p.grep(*.value.defined) ) });
    @e.grep({ .<time> ~~ Str && (try DateTime.new(.<time>)) })
      .sort({ -DateTime.new(.<time>).Instant, .<run> // '' }).List
}

# --- tako fire (§44.3) ------------------------------------------------------------------

#| One HTTP request to Tako on 127.0.0.1:`port` as `tako fire` sends it:
#| `{status, json}`, or Nil when nothing (complete) came back in `wait` s.
sub http-json(Int $port, Str $method, Str $path, $body?, Real :$wait = 120 --> Hash) is export {
    my $conn = (try await IO::Socket::Async.connect('127.0.0.1', $port)) // return Nil;
    my $text = $body.defined ?? to-json($body, :!pretty) !! '';
    my $got = Buf.new;
    my $closed = Promise.new;
    $conn.Supply(:bin).tap({ $got.append($_) }, done => { $closed.keep }, quit => { $closed.keep });
    try await $conn.print("$method $path HTTP/1.1\r\nHost: 127.0.0.1:$port\r\nAccept: application/json\r\n"
                        ~ ($method eq 'POST' ?? "Content-Type: application/json\r\n" !! '')
                        ~ "Content-Length: {$text.encode.elems}\r\nConnection: close\r\n\r\n$text");
    await Promise.anyof($closed, Promise.in($wait));
    $conn.close;
    my ($head, $rest) = $got.decode('utf8-c8').split("\r\n\r\n", 2);
    return Nil unless ($head // '') ~~ /^ 'HTTP/1.' \d ' ' (\d+)/ && $rest.defined;
    %( status => +$0, json => (try from-json($rest)) )
}

#| Appends `text` as one line to `~/.tako/fire.log`, after the time and the id.
sub fire-line(IO() $home, Str $id, Str $text) is export {
    my $file = fire-log-file($home);
    $file.parent.mkdir;
    my $fh = $file.open(:a);
    $fh.print("{DateTime.now.truncated-to('second')} $id $text\n");
    $fh.close;
}

#| `tako fire ID` (§44.3). Rolls fire.log at 5 MiB; starts or reuses a Tako
#| (`app-open` with `serve`, a page opened nowhere); calls E79; on `fired`
#| holds `caffeinate -i -w <pid>` while the run's E1 row is `running` with
#| no wait, reading it every `poll` seconds, and lets go at anything else or
#| after three failed reads. Each fire ends with one line in fire.log.
#| §47.4: a failed fire, a daily-budget skip, and a run that stops needing
#| you open Tako's page in the background (`notify`) when E13's `pages` is
#| 0; the line says ` · opened the page` or ` · page not opened: <why>` (a
#| wait gets its own line).
#| Returns the exit code: 1 when no Tako answered or E79 did not, else 0.
sub fire-schedule(Str $id, IO() :$home!, :@serve!, Int :$port = 8256, Str :$checkout = '',
         :@caffeinate = ('/usr/bin/caffeinate',), Real :$poll = 30, :&pause = &sleep, Real :$timeout = 30,
         :@notify = notify-command(), :&say = -> $ { } --> Int) is export {
    my $log = fire-log-file($home);
    $log.parent.mkdir;
    $log.rename($home.add('.tako/fire.log.1')) if $log.e && $log.s > FIRE-LOG-MAX;
    my &line = -> Str $text { fire-line($home, $id, $text); say("$id $text") };

    # The root page for a failed or skipped fire: its `! N` line atop Runs
    # shows it (there is no link to a schedule row); a run's own tab for a
    # wait (url.ts tabFromUrl). Every url carries new=1: the page shows its
    # first answer as new, not as a baseline. '' when a page is open: that page tells you.
    my $root = "http://127.0.0.1:$port/";
    my $root-new = "{$root}?new=1";
    my &told = -> Str $url {
        pages-open($port) ?? ''
          !! do with notify($url, :@notify) { " · page not opened: {.subst(/\s+/, ' ', :g)}" } else { ' · opened the page' }
    };

    my &failed = -> Str $error, Bool :$up = True {
        log-schedule(%( schedule => $id, outcome => 'failed', :$error ), :$home);
        line("failed: $error" ~ ($up ?? told($root-new) !! ' · page not opened: no Tako runs'));
        1
    };
    my $why = '';
    my $found = app-open(:$port, :$home, cwd => $home, :@serve, :$checkout, :$timeout,
                         tell => -> $m, :$log { $why = $m }, open-url => -> $ { });
    return failed($why || "No Tako answered on port $port.", :!up) without $found;

    # A fire Tako refused (404, 409) or did not answer is a schedule-log
    # line too, so the schedule's row says why (§44.5); the failures the
    # server decides itself it logs itself.
    my $r = http-json($port, 'POST', "/api/schedules/$id/fire", {});
    return failed("Tako did not answer POST /api/schedules/$id/fire.") unless $r && $r<json> ~~ Associative;
    my %a = $r<json>;
    return failed(%a<error> // "HTTP $r<status>") if $r<status> != 200;
    given %a<outcome> // '' {
        when 'skipped' {
            line("skipped {%a<why>}" ~ (%a<run> ?? " ({%a<run>})" !! '')
                 ~ ((%a<why> // '') eq 'daily-budget' ?? told($root-new) !! ''));
            return 0;
        }
        when 'fired' { line("fired %a<run>") }
        default {
            my $error = %a<error> // 'no outcome';
            line("failed: $error" ~ told($root-new));
            return 0;
        }
    }

    my $row = hold-awake(%a<project>, %a<run>, :$port, :@caffeinate, :$poll, :&pause);
    if $row && needs-you(~($row<state> // ''), ($row<waits> // []).list, $row<worktrees>, $row<pause>) {
        my $t = told("{$root}?project={url-part(~%a<project>)}&run={url-part(~%a<run>)}&new=1");
        line("needs you (%a<run>)$t") if $t;
    }
    0
}

# --- Open the page when no page is open (§47.4) ------------------------------------------

#| The open command: TAKO_NOTIFY (words) when set, else `/usr/bin/open -g`
#| (macOS: opens the url in the browser without bringing it forward). The
#| url follows as argv, never through a shell.
sub notify-command(--> List) is export {
    my @set = (%*ENV<TAKO_NOTIFY> // '').words;
    @set ?? @set.List !! ('/usr/bin/open', '-g')
}

#| Opens `url` in the background: Nil when it worked, else why not (its
#| error output). Never dies, also where `open` is missing; a command still
#| running after `wait` s is killed, so it cannot hold `tako fire` (and its
#| caffeinate) up.
sub notify(Str $url, :@notify = notify-command(), Real :$wait = 10 --> Str) is export {
    my $p = Proc::Async.new(|@notify, $url);
    my $err = '';
    # A program that cannot start quits both supplies: handled, or it kills tako fire.
    $p.stdout.tap(-> $ { }, quit => -> $ { }); $p.stderr.tap(-> $e { $err ~= $e }, quit => -> $ { });
    my $done = try $p.start;
    return "cannot run {@notify.head}: {$!.message}" without $done;
    await Promise.anyof($done, Promise.in($wait));
    unless $done {
        try $p.kill(SIGKILL);
        try await Promise.anyof($done, Promise.in(5));
        return "{@notify.head.IO.basename} did not end within $wait s";
    }
    my $proc = try $done.result;
    return "cannot run {@notify.head}: {$!.message}" without $proc;
    $proc.exitcode == 0 ?? Nil !! ($err.trim || "exit {$proc.exitcode}")
}

#| A query value as URLSearchParams reads it: every byte outside
#| A-Z a-z 0-9 - . _ ~ as %XX.
sub url-part(Str $s --> Str) {
    $s.encode.list.map({ .chr ~~ /<[A..Za..z0..9\-._~]>/ ?? .chr !! '%' ~ .fmt('%02X') }).join
}

#| How many pages are open: E13's `pages` (§47.4). No answer counts as 0.
sub pages-open(Int $port --> Int) is export {
    my $r = http-json($port, 'GET', '/api/projects', wait => 10);
    $r && $r<status> == 200 && $r<json> ~~ Associative && $r<json><pages> ~~ Int ?? $r<json><pages> !! 0
}

#| §44.3 step 4: `caffeinate -i -w <own pid>` while the run's E1 row (of
#| project `project`) is `running` with no wait; read every `poll` s. Any
#| other row, or three failed reads in a row, lets go: caffeinate is stopped.
#| Returns the row that let go; Nil after three failed reads.
sub hold-awake(Str $project, Str $run, Int :$port!, :@caffeinate!, Real :$poll!, :&pause! --> Associative) {
    my $awake = Proc::Async.new(|@caffeinate, '-i', '-w', ~$*PID);
    $awake.stdout.tap(-> $ { }); $awake.stderr.tap(-> $ { });
    my $done = $awake.start;
    LEAVE { try $awake.kill(SIGTERM); try await Promise.anyof($done, Promise.in(5)) }
    my $misses = 0;
    loop {
        pause($poll);
        my $rows = http-json($port, 'GET', "/api/projects/$project/runs", wait => 30);
        my $row = $rows && $rows<status> == 200 && $rows<json> ~~ Associative
            ?? ($rows<json><runs> // []).first({ $_ ~~ Associative && .<id> eq $run }) !! Nil;
        unless $row {
            return Nil if ++$misses >= 3;
            next;
        }
        $misses = 0;
        return $row unless ($row<state> // '') eq 'running' && !($row<waits> // []).elems;
    }
}
