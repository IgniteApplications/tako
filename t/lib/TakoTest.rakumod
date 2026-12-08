#| Helpers for the runner tests: scratch git repositories, recorded stream
#| lines, and a Tako::Runner wired to t/bin/fake-claude.raku.
unit module TakoTest;
use JSON::Fast;
use Tako::Runner;
use Tako::Projects;

# The scratch repositories below live in the system temp folder, which E13
# and E33 hide (api.md §9.1); t/37-project-hygiene.rakutest sets it again.
set-temp-roots(());

# `prove6 -I.` (CI) hands the checkout on as RAKULIB=. — relative, so a
# raku started in a scratch repository (the fake claude) would read `.` there
# and leave a .precomp folder in its diff. Absolute for every child.
%*ENV<RAKULIB> = %*ENV<RAKULIB>.split(',').map({ .contains('#') || .IO.is-absolute ?? $_ !! .IO.absolute }).join(',')
    if %*ENV<RAKULIB>;

# A Mac idle-sleeps after a minute without a hand on it, agents' test runs
# included; on wake every timer fires at once: a GET to the test server is
# asked again (a second call to the stub curl), a deadline passes. The test
# keeps the Mac awake while it runs; caffeinate ends with this process.
my $awake = do if '/usr/bin/caffeinate'.IO.x {
    my $p = Proc::Async.new('/usr/bin/caffeinate', '-i', '-s', '-w', ~$*PID);
    $p.stdout.tap(-> $ { }); $p.stderr.tap(-> $ { });
    $p.start;
    $p
}

my $fake = $?FILE.IO.parent.parent.add('bin/fake-claude.raku').absolute;

# No test reaches the user's ~/.tako, ~/.claude or ~/Applications (api.md §37.7:
# `Proc::Async.new(:ENV)`, which Rakudo ignores, let a child write the real
# ~/.tako/usage.jsonl). This process and every child it starts, with or
# without its own ENV, get a scratch HOME; `$*HOME` too, which a Runner or
# Server takes by default. `real-home` is the one found at start-up.
my $real-home = %*ENV<HOME> // ~($*HOME // '');
PROCESS::<$HOME> = temp-home();
%*ENV<HOME> = ~$*HOME;
die "TakoTest: HOME is still the real one ($real-home); a test would write there."
    if $real-home && ($*HOME.Str | %*ENV<HOME>) eq $real-home;

# No test reaches the real launchctl (api.md §44.13): Tako uses TAKO_LAUNCHCTL,
# here a stub that appends its arguments to TAKO_FAKE_LAUNCHCTL_LOG.
%*ENV<TAKO_LAUNCHCTL> = "{$*EXECUTABLE.absolute} {$?FILE.IO.parent.parent.add('bin/fake-launchctl.raku').absolute}";
%*ENV<TAKO_FAKE_LAUNCHCTL_LOG> = $*TMPDIR.add("tako-launchctl-{$*PID}-{(^1_000_000_000).pick}.jsonl").absolute;
%*ENV<TAKO_FAKE_LAUNCHCTL_FAIL>:delete;
die "TakoTest: TAKO_LAUNCHCTL would reach the real launchctl."
    if %*ENV<TAKO_LAUNCHCTL>.words.head.IO.basename eq 'launchctl';

# No test opens a real page (api.md §47.4): `tako fire` uses TAKO_NOTIFY,
# here a stub that appends its arguments (the url) to TAKO_FAKE_NOTIFY_LOG.
%*ENV<TAKO_NOTIFY> = "{$*EXECUTABLE.absolute} {$?FILE.IO.parent.parent.add('bin/fake-notify.raku').absolute}";
%*ENV<TAKO_FAKE_NOTIFY_LOG> = $*TMPDIR.add("tako-notify-{$*PID}-{(^1_000_000_000).pick}.jsonl").absolute;
%*ENV<TAKO_FAKE_NOTIFY_FAIL>:delete;
die "TakoTest: TAKO_NOTIFY would reach the real open."
    if %*ENV<TAKO_NOTIFY>.words.head.IO.basename eq 'open' || !%*ENV<TAKO_NOTIFY>.words;

#| The HOME this test process was started with (fixtures scrub it); never
#| hand it to a server, a runner or a child.
sub real-home(--> Str) is export { $real-home }

# Every server process a test starts ends with the test, even when the test
# dies or fails half-way (api.md §37.7: one ran 12 h after its test).
my @children;
my $children-lock = Lock.new;

#| Kills `child` when this test process exits, however it exits: a
#| Proc::Async, or the pid of a detached process (a `tako serve` that
#| `app-open` started). Use it beside a LEAVE that stops it sooner.
sub kill-at-exit($child) is export { $children-lock.protect: { @children.push: $child } }

END {
    for $children-lock.protect({ @children.List }) -> $c {
        if $c ~~ Proc::Async { try $c.kill(SIGKILL) }
        elsif $c ~~ Int && !$*DISTRO.is-win {
            # Only while that pid is still a `serve`: by now it may have ended and been reused.
            try {
                my $ps = run 'ps', '-o', 'command=', '-p', ~$c, :out, :err;
                my $cmd = $ps.out.slurp(:close); $ps.err.slurp(:close);
                next unless $cmd ~~ / « 'serve' » /;
                my $p = run 'kill', '-9', ~$c, :out, :err; $p.out.slurp(:close); $p.err.slurp(:close)
            }
        }
    }
}

sub temp-dir(Str $name = 'tako' --> IO::Path) is export {
    my $dir = $*TMPDIR.add("$name-{$*PID}-{(^1_000_000_000).pick}");
    $dir.mkdir;
    $dir
}

#| A scratch HOME as Tako expects one (never the real one): a stand-in
#| ~/.claude/CLAUDE.md, the prompt of the shipped framework `full`, which a
#| project without a chosen framework runs with (api.md §12.2).
sub temp-home(--> IO::Path) is export {
    my $home = temp-dir('tako-home');
    $home.add('.claude').mkdir;
    $home.add('.claude/CLAUDE.md').spurt("# Scratch CLAUDE.md for tests\n");
    $home
}

sub git-ok(IO::Path $dir, *@args) {
    my $p = run 'git', |@args, :cwd($dir), :out, :err;
    $p.out.slurp(:close); $p.err.slurp(:close);
}

#| A git repository with one commit and two agent files: `builder` (with
#| a `tools:` line) and `reviewer` (without one).
sub make-repo(--> IO::Path) is export {
    my $repo = temp-dir('tako-repo');
    git-ok($repo, 'init', '-q');
    git-ok($repo, 'config', 'user.email', 'test@example.invalid');
    git-ok($repo, 'config', 'user.name', 'Tako Test');
    $repo.add('README.md').spurt("Hello\n");
    $repo.add('.claude/agents').mkdir;
    $repo.add('.claude/agents/builder.md').spurt(q:to/END/);
        ---
        name: builder
        description: Builds things
        tools: Read, Edit, Write, Bash
        model: sonnet
        ---
        You build what you are asked to build.
        END
    $repo.add('.claude/agents/reviewer.md').spurt(q:to/END/);
        ---
        name: reviewer
        description: Reviews things
        ---
        You review.
        END
    git-ok($repo, 'add', '-A');
    git-ok($repo, 'commit', '-q', '-m', 'start');
    $repo
}

# --- HTTP to a test server -----------------------------------------------------

#| What a server on 127.0.0.1:`port` sends back for `request`, until it
#| closes the connection (Tako answers with `Connection: close`) or
#| `wait` seconds are up. Empty when nothing came.
sub http-raw(Int $port, $request, Real :$wait = 60 --> Buf) is export {
    my $conn = await IO::Socket::Async.connect('127.0.0.1', $port);
    my $got = Buf.new;
    my $closed = Promise.new;
    $conn.Supply(:bin).tap({ $got.append($_) }, done => { $closed.keep }, quit => { $closed.keep });
    await ($request ~~ Blob ?? $conn.write($request) !! $conn.print($request));
    await Promise.anyof($closed, Promise.in($wait));
    $conn.close;
    $got
}

#| One request to the test server: `status`, `headers` (lower-case names),
#| `body` (text), `bytes` (the body as sent) and `json` (the body parsed
#| when it is application/json, else Nil). A Str `body` goes as it is,
#| anything else as JSON. A loaded machine can be slow to answer: an
#| empty answer to a GET is asked again (`tries` times in all); a POST is
#| never repeated, the server may have acted on it. No answer dies with
#| the request named.
sub http-request(Int $port, Str $method, Str $path, :$body, :%headers, Str :$host = "127.0.0.1:$port",
                 Str :$type = 'application/json', Real :$wait = 60, Int :$tries = 3 --> Hash) is export {
    my $text = $body.defined ?? ($body ~~ Str ?? $body !! to-json($body, :!pretty)) !! '';
    my $req = "$method $path HTTP/1.1\r\nHost: $host\r\n"
            ~ ($type && ($method eq 'POST' || $text) ?? "Content-Type: $type\r\n" !! '')
            ~ %headers.map({ "{.key}: {.value}\r\n" }).join
            ~ "Content-Length: {$text.encode.elems}\r\n\r\n$text";
    my $got = Buf.new;
    my $n = 0;
    while !$got && $n++ < ($method eq 'GET' ?? $tries !! 1) {
        $got = http-raw($port, $req, :$wait);
    }
    die "No answer from the test server: $method $path on port $port, $n {$n == 1 ?? 'try' !! 'tries'} "
      ~ "of $wait s each." unless $got;
    my $all = $got.decode('latin-1');
    die "Not an HTTP answer to $method $path: {$all.substr(0, 200).raku}" unless $all.contains("\r\n\r\n");
    my $head = $all.split("\r\n\r\n", 2)[0];
    my @h = $head.lines;
    my $status = +@h.shift.words[1];
    my %h = @h.map({ my ($k, $v) = .split(':', 2); $k.lc => $v.trim });
    # Bytes, not characters: "\r\n" is one character in Raku.
    my $bytes = $got.subbuf($head.encode('latin-1').elems + 4);
    my $text-body = $bytes.decode('utf8-c8');
    %( :$status, headers => %h, body => $text-body, :$bytes,
       json => ((%h<content-type> // '') eq 'application/json' ?? from-json($text-body) !! Nil) )
}

# --- Recorded stream lines ------------------------------------------------------

sub init-line(--> Hash) is export {
    { type => 'system', subtype => 'init', session_id => 'SESSION', tools => <Read StructuredOutput> }
}

sub text-line(Str $text --> Hash) is export {
    { type => 'assistant', message => { content => [{ type => 'text', :$text },] } }
}

sub result-line(:$subtype = 'success', :$cost = 0.1, :$so, :@denials, :@errors,
                :$is-error = False, :$text = 'done' --> Hash) is export {
    my %r = type => 'result', :$subtype, is_error => $is-error, total_cost_usd => $cost,
            session_id => 'SESSION', permission_denials => @denials.Array,
            usage => { input_tokens => 10, cache_read_input_tokens => 5, output_tokens => 3 },
            result => $so ?? to-json($so, :!pretty) !! $text;
    %r<structured_output> = $so if $so;
    %r<errors> = @errors.Array if @errors;
    %r
}

#| A `rate_limit_event` as Claude Code 2.1.332 sends it on every call
#| (docs/decisions/notes/usage-probe.md): both windows in `unifiedWindows`.
sub rate-limit-line(Real :$five = 0.44, Real :$week = 0.76, Int :$five-resets = 1795866600,
                    Int :$week-resets = 1795899600 --> Hash) is export {
    { type => 'rate_limit_event',
      rate_limit_info => { status => 'allowed', resetsAt => $five-resets, rateLimitType => 'five_hour',
                           overageStatus => 'allowed', isUsingOverage => False,
                           unifiedWindows => {
                               five_hour => { utilization => $five, resetsAt => $five-resets, status => 'allowed' },
                               seven_day => { utilization => $week, resetsAt => $week-resets, status => 'allowed' } } } }
}

#| A whole successful call: init, reply text, result.
sub ok-call(Str $text = 'All done.', :$so = {}, :$cost = 0.1, *%more --> Hash) is export {
    { lines => [init-line(), text-line($text), result-line(:$so, :$cost)], |%more }
}

# --- The fake --------------------------------------------------------------------

#| Points the fake at a list of calls; returns the file it logs its args to.
sub fake-calls(@calls --> IO::Path) is export {
    my $dir = temp-dir('tako-fake');
    my $scenario = $dir.add('scenario.json');
    $scenario.spurt(to-json({ calls => @calls }));
    %*ENV<TAKO_FAKE_SCENARIO> = $scenario.absolute;
    %*ENV<TAKO_FAKE_LOG> = $dir.add('args.jsonl').absolute;
    $dir.add('args.jsonl')
}

#| The argument lists the fake received, one per call.
sub fake-args(IO::Path $log --> List) is export {
    $log.e ?? $log.lines.map({ from-json($_) }).List !! ()
}

sub fake-command(--> List) is export { ($*EXECUTABLE.absolute, $fake) }

#| A runner on a new run folder in `repo`, using the fake.
sub fake-runner(IO::Path $repo, %graph, *%opts --> Tako::Runner) is export {
    my $dir = new-run-dir(:$repo, template => %graph<pipeline>, slug => 'test',
                          run-tako => "# test\n");
    Tako::Runner.new(:$dir, :$repo, :%graph, claude => fake-command(),
                     sleep => -> $ { }, home => temp-home(), |%opts)
}

sub types(Tako::Runner $r --> List) is export {
    $r.log.events.map({ .<block> ?? "{.<type>} {.<block>}" !! .<type> }).List
}

# --- Small graphs --------------------------------------------------------------

sub stage(Str $id, Str $performer, *%more --> Hash) is export {
    { :$id, kind => 'stage', name => $id, optional => False, interactive => False,
      performer => { kind => $performer.starts-with('/') ?? 'skill' !! 'agent', name => $performer },
      inputs => [], task => Nil, when => Nil, |%more }
}

sub run-block(Str $id, Str $command, *%more --> Hash) is export {
    { :$id, kind => 'run', name => $id, optional => False,
      command => { kind => 'text', value => $command }, when => Nil, |%more }
}

sub gate(Str $id, *%more --> Hash) is export {
    { :$id, kind => 'gate', name => $id, optional => False, inputs => [],
      message => Nil, when => Nil, |%more }
}

sub loop-block(Str $id, %until, Int $max, **@children --> Hash) is export {
    { :$id, kind => 'loop', name => Nil, optional => False, :%until, :$max,
      children => @children.Array }
}

sub graph(**@blocks --> Hash) is export {
    { pipeline => 'test', file => 'run.tako', line => 1, parameters => [], blocks => @blocks.Array }
}

sub input(Str $ref, $result = Nil, Bool :$maybe = False --> Hash) is export {
    { :$ref, :$result, :$maybe }
}

sub test(Str $block, Str $value, Bool :$not = False --> Hash) is export {
    { :$block, :$value, :$not }
}
