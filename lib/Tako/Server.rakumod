use JSON::Fast;
use Tako::Runs;
use Tako::Runner;
use Tako::Parse;
use Tako::EventLog;
use Tako::Projects;
use Tako::Session;
use Tako::Claude;
use Tako::Base64;
use Tako::Worktree;
use Tako::Git;
use Tako::Framework;
use Tako::Builder;
use Tako::Grammar;
use Tako::Readiness;
use Tako::Attention;
use Tako::State;
use Tako::Usage;
use Tako::Estimate;
use Tako::Linear;
use Tako::Jira;
use Tako::Graph;
use Tako::GitPanel;
use Tako::Conductor;
use Tako::Snippets;
use Tako::Commands;
use Tako::Rules;
use Tako::Statuses;
use Tako::Pipelines;
use Tako::Spend;
use Tako::Schedule;
use Tako::App;
use Tako::Accounts;
use Tako::Files;

#| The local HTTP API (docs/api.md, ADR-004): plain Raku on
#| `IO::Socket::Async`, bound to 127.0.0.1 only. One server serves many
#| projects (api.md §9, ADR-009). Every answer is computed from the files
#| on disk. Held in memory: one Runner per run (its log lock and its runner
#| lock), keyed by project and run id, and the background task that drives
#| it; and E33's two memos (Tako::Attention, api.md §15.4, §18.2), each rebuilt
#| from the files when a stat shows a change, never read by a POST. A POST
#| writes its event first, then acts.
unit class Tako::Server;

has IO::Path $.repo is required;    #= `--repo`: the first project, if it is one
has Int  $.port = 8256;             #= 0: any free port (tests)
has      $.home = $*HOME;           #= where ~/.tako and ~/.claude live
has      @.claude = (%*ENV<TAKO_CLAUDE> // 'claude').words;
#| The built web app: `--web` (bin/tako), else TAKO_WEB, else the
#| checkout's web/dist. A folder whose `dist/` holds the build works too.
has IO::Path $.dist = (%*ENV<TAKO_WEB> || $?FILE.IO.parent.parent.parent.add('web/dist')).IO;
has Real $.ping = 15;               #= seconds between SSE keep-alive comments
has Real $.poll = 1;                #= seconds between checks of events.jsonl besides the watch
has Real $.chat-idle = 1800;        #= seconds a chat's process may idle on "your turn"
#| Calls `&then` after `seconds` (api.md §23.4: the resume after the 5-hour
#| reset). Tests pass one that fires at once and notes the seconds.
has &.timer = -> Real $seconds, &then { Promise.in($seconds).then({ then() }); Nil };
has &.clock = { DateTime.now };     #= the local time the pace is computed at (api.md §32.3; tests fake it)
#| `--idle-stop` (api.md §37.3): stop once no page has been open and
#| nothing has worked for this many seconds; undefined: never by itself.
has Real $.idle-stop;

has $!tap;
has Int $!bound;
has %!runners;                      # "project id\0run id" -> Tako::Runner
has %!drivers;                      # "project id\0run id" -> { active, again }
has Lock $!lock  = Lock.new;        # one command at a time; guards the hashes above
has Lock $!drive = Lock.new;
has atomicint $!streams = 0;
has atomicint $!presence = 0;       # open E58 streams: pages open (api.md §37.2)
has Promise $!stopped = Promise.new; # kept, with the line that says why, when the server stops itself (§37.3)
has atomicint $!ending = 0;          # 1 once `!end` began: it runs once
has %!armed;                        # "project id\0run id" -> seq of the run-paused whose reset timer has not fired
has Tako::Attention $!attention;    # E33's memos
has %!refreshing;                   # account id -> True while E35's call runs for it (api.md §45.5)
has %!backoff;                      # account id -> no poll calls before this Instant (api.md §31.2; memory only)
has Lock $!refresh-lock = Lock.new; # guards the two hashes above
has Lock $!accounts-lock = Lock.new; # one write of accounts.json at a time (E81, E82); never taken inside $!lock
has Tako::Estimate $!estimate;      # E38's memos
has Tako::Spend $!spend;            # E74's memos (api.md §43.5)
has %!resets;                       # "project id\0run id" -> seq of the run-paused a reset timer is armed for
has Tako::Linear::Memo $!linear;    # E39's memo of Linear's answers (api.md §26.3)
has Tako::Jira::Memo $!jira;        # E44's memo of Jira's answers (api.md §28.5)
has %!git-actions;                  # project id -> the panel action or E21 merge running there (api.md §29.3)
has %!drafts;                       # project id -> True while E53's call runs there
has Lock $!git-lock = Lock.new;     # guards the two hashes above; taken inside $!lock, never around it
#| Where schedules' LaunchAgents go (api.md §44.2); default `~/Library/LaunchAgents` of `home`.
has IO::Path $.launch-agents;
#| The launchctl command (api.md §44.13): TAKO_LAUNCHCTL when set, else /bin/launchctl.
has @.launchctl = launchctl-command();
#| The Tako checkout a schedule's LaunchAgent runs `bin/tako fire` from.
has IO::Path $.checkout = $?FILE.IO.parent.parent.parent.absolute.IO;
has Lock $!schedules-lock = Lock.new; # one write of schedules.json at a time; never taken inside $!lock
has %!fire-locks;                   # schedule id -> the Lock E79 holds while it decides (api.md §44.4)

submethod TWEAK() {
    $!attention = Tako::Attention.new(serve => $!repo, home => ($!home // $*HOME).IO);
    $!estimate = Tako::Estimate.new(home => ($!home // $*HOME).IO);
    $!spend = Tako::Spend.new(home => ($!home // $*HOME).IO);
    $!linear = Tako::Linear::Memo.new(home => ($!home // $*HOME).IO);
    $!jira = Tako::Jira::Memo.new(home => ($!home // $*HOME).IO);
}

#| E39's memo, for tests: how many calls went to Linear.
method linear-memo(--> Tako::Linear::Memo) { $!linear }

#| E44's Jira memo, for tests: how many calls went to Jira.
method jira-memo(--> Tako::Jira::Memo) { $!jira }

#| E74's memos, for tests: how many files they read.
method spend-memo(--> Tako::Spend) { $!spend }

#| E33's memos, for tests: how many logs it folded, how many lists it read.
method attention-memo(--> Tako::Attention) { $!attention }

my %STATUS = 200 => 'OK', 201 => 'Created', 202 => 'Accepted', 204 => 'No Content', 400 => 'Bad Request', 403 => 'Forbidden',
             404 => 'Not Found', 405 => 'Method Not Allowed', 409 => 'Conflict', 413 => 'Payload Too Large',
             431 => 'Request Header Fields Too Large', 500 => 'Internal Server Error', 502 => 'Bad Gateway';

my %TYPES = html => 'text/html; charset=utf-8', js => 'text/javascript; charset=utf-8',
            css => 'text/css; charset=utf-8', json => 'application/json',
            svg => 'image/svg+xml', png => 'image/png', ico => 'image/x-icon',
            woff2 => 'font/woff2', woff => 'font/woff', map => 'application/json',
            txt => 'text/plain; charset=utf-8', jpg => 'image/jpeg', jpeg => 'image/jpeg',
            gif => 'image/gif', webp => 'image/webp', pdf => 'application/pdf', md => 'text/markdown; charset=utf-8';

#| At most this many bytes per request body (api.md §1).
my constant MAX-BODY = 32 * 1024 * 1024;

# --- Life cycle ------------------------------------------------------------------

#| Listens, then recovers the runs a previous Tako left unfinished
#| (runner.md §6); commands wait for the recovery. Returns self; `port` is
#| the port bound. Dies with a one-line message when it cannot listen, so
#| nothing is recovered by a server that cannot serve.
method start(--> Tako::Server) {
    my $refused = Promise.new;
    $!tap = IO::Socket::Async.listen('127.0.0.1', $!port).tap(-> $conn {
        start {
            CATCH { default { note "Tako server: {.message}"; try $conn.close } }
            self!connection($conn);
        }
    }, quit => { $refused.keep($_) unless $refused });
    await Promise.anyof($!tap.socket-port, $refused);
    if $refused {
        my $why = $refused.result.message;
        die $why ~~ /:i 'in use'/
            ?? "port $!port is in use — use --port N"
            !! "cannot listen on 127.0.0.1:$!port: $why";
    }
    $!bound = $!tap.socket-port.result;
    remove-mcp-leftovers(home => ($!home // $*HOME).IO);
    $!lock.protect: { self!recover-all };
    self!watch-idle if $!idle-stop;
    self
}

method port(--> Int) { $!bound // $!port }

#| Stops listening and ends the chat processes: each ends with its input
#| closed, and its MCP file goes with it (api.md §10.1: the sessions stay).
#| The runner locks are given up, so another server may take the runs.
method stop() {
    # Once: a second close of the listener never returns (E57, --idle-stop, then a test's LEAVE).
    my $tap = $!tap;
    $tap.close if $tap && cas($!tap, $tap, Nil) === $tap;
    # halt first: a stage's ended call is written as nothing, not as a failure (§37.4).
    for $!lock.protect({ %!runners.values.List }) { .halt; .close-chats; .release }
    end-calls(home => self!home);     # E35's read, E53's draft: nothing would take them up (§37.3)
}

#| How many SSE streams are open right now.
method streams(--> Int) { ⚛$!streams }

#| How many E58 presence streams are open: pages open (api.md §37.2).
method presence(--> Int) { ⚛$!presence }

#| Kept when the server stopped itself (E57, `--idle-stop`), with the line
#| that says why; `tako serve` ends on it (api.md §37.3). Never by `stop`.
method stopped(--> Promise) { $!stopped }

#| api.md §37.3, §37.4: the same stop as SIGINT, once. First the
#| `~/.tako/serve.pid` that names this process goes (what `app stop`
#| expects), then the listener and the chats, then `stopped` is kept.
method !end(Str $why) {
    return unless cas($!ending, 0, 1) == 0;
    my $pid = self!home.add('.tako/serve.pid');
    try $pid.unlink if ((try $pid.slurp.trim) // '') eq ~$*PID;
    # Kept even when a runner does not let go: else `tako serve` would live on
    # with no listener and no serve.pid, where `app stop` cannot find it.
    try self.stop;
    note "Tako server: stopping: $!" if $!;
    try $!stopped.keep($why);
}

#| api.md §37.3: one check every `idle-stop`/12 seconds; the 12th check in
#| a row that finds no page and nothing working stops the server. Each
#| check sets the timer for the next, so a sleeping Mac neither counts nor
#| catches up: sleep is never idle time.
method !watch-idle() {
    my $every = $!idle-stop / 12;
    my $quiet = 0;
    my sub check() {
        return if $!stopped || !$!tap;      # stopped: by itself, or by `stop` (SIGINT, a test)
        CATCH { default { note "Tako server: idle check: {.message}"; Promise.in($every).then({ check }) } }
        $quiet = self.presence || self!working-at-all ?? 0 !! $quiet + 1;
        if $quiet >= 12 { self!end("Tako stopped: no page open for {span($!idle-stop)}.") }
        else            { Promise.in($every).then({ check }) }
    }
    Promise.in($every).then({ check });
}

sub span(Real $s --> Str) {
    $s %% 60 ?? "{$s div 60} minute{$s == 60 ?? '' !! 's'}" !! "{+$s.round(0.1)} second{$s == 1 ?? '' !! 's'}"
}

#| api.md §37.3 "Working", in memory: a driver is active, a budget reset
#| timer is armed for a pause that still holds, or a git action or draft
#| is in flight. Not `busy-ids`: a gate left waiting would keep Tako up.
method !working-at-all(--> Bool) {
    return True if $!drive.protect({ so %!drivers.values.first(*<active>) });
    return True if $!git-lock.protect({ %!git-actions || %!drafts });
    for $!drive.protect({ %!armed.pairs.List }) -> (:key($k), :value($seq)) {
        my $runner = $!lock.protect({ %!runners{$k} }) // next;
        return True if ((try $runner.reset-due) // {})<seq> ~~ $seq;
    }
    False
}

#| E57's rows (api.md §37.4): one per block a driven run is working on.
method !working-rows(--> List) {
    my @keys = $!drive.protect({ %!drivers.grep(*.value<active>)».key.sort.List });
    eager @keys.map(-> $key {
        my ($p, $id) = $key.split("\0", 2);
        my $runner = $!lock.protect({ %!runners{$key} });
        my $name = (self!project($p) // {})<name> // $p;
        my %blocks = $runner ?? ((try $runner.state) // {})<blocks> // {} !! {};
        my @b = %blocks.grep({ .value<state> eq 'running' && .value<started>.defined })».key.sort;
        @b ?? @b.map({ %( run_project => $name, run => $id, block => $_ ) }).Slip
           !! %( run_project => $name, run => $id, block => Any )
    })
}

#| E57 (api.md §37.4): 202 and stop after the answer is sent; 409 naming
#| the work while Claude works, unless `force`. `by: "dock"` (Tako.app's
#| Quit, §38.4) only changes the log line.
method !quit(%req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    my $force = $body<force> // False;
    return error(400, 'force must be true or false, like {"force": true}.') unless $force ~~ Bool;
    return error(400, 'by is "dock" or left out, like {"by": "dock"}.') if ($body<by>:exists) && ($body<by> // '') ne 'dock';
    my $from = $body<by> ?? 'the Dock' !! 'the page';
    unless $force {
        if self!working-rows -> @rows {
            my %by-run;
            for @rows { %by-run{"{.<run_project>} · {.<run>}"}.push: .<block> // () }
            my $n = %by-run.elems;
            my $what = %by-run.sort.map({ .value ?? "{.key} ({.value.join(', ')})" !! .key }).join('; ');
            return json(409, %( error => "Claude is working in $n run{$n == 1 ?? '' !! 's'}: $what. Quit anyway?",
                                working => @rows.Array ));
        }
    }
    %( |json(202, { stopping => True }), after => { self!end("Tako stopped from $from.") } )
}

#| True while a background task drives the run (of the first project, or
#| of the project with id `project`).
method driving(Str $id, Str $project? --> Bool) {
    my $p = $project // (self!project // return False)<id>;
    $!drive.protect: { so %!drivers{"$p\0$id"}<active> }
}

#| At start: the unfinished runs of every listed project (api.md §9.1).
method !recover-all() {
    my @all = list-projects(serve => $!repo, :$!home);
    for @all -> %p {
        try { self!recover-project(project(%p)); CATCH { default { note "Tako server: {%p<path>}: {.message}" } } }
        self!orphans(%p, @all);
    }
}

#| At start, in a project Tako ran in: `git worktree prune`, then one line
#| naming the worktree folders, `tako/*` branches and pins without a run
#| (E13 `orphans`), which are kept (runner.md §12, "Orphans"). Then the
#| leftover pins (api.md §30.3) are removed, one line naming their runs.
method !orphans(%p, @all) {
    my $path = %p<path>.IO;
    my $home = ($!home // $*HOME).IO;
    return unless $path.add('.tako').d || worktrees-home($path, :$home).d;
    try git-call($path, 'worktree', 'prune');
    my %o = %p<orphans> // return;
    note "Tako server: {%p<name>}: {%o<count>} left over without a run, nothing removed: "
         ~ (|%o<folders>, |%o<branches>, |%o<pins>).join(', ') if %o<count>;
    my @gone = leftover-pins($path, :$home).grep({ !run-claimed(@all, %p, $_) });
    my @removed = @gone.grep({ with unpin-run($path, $_) { note "Tako server: {%p<name>}: $_"; False } else { True } });
    note "Tako server: {%p<name>}: removed the pins of {+@removed} run{@removed == 1 ?? '' !! 's'} "
         ~ "that are gone: {@removed.join(', ')}" if @removed;
}

method !recover-project(%proj) {
    for run-ids(%proj<path>) -> $id {
        my %run = self!load(%proj, $id) // next;
        next if %run<state><imported>;        # a record: never recovered (api.md §8)
        # A worktree with an open step (runner.md §12, "Recovery").
        if (%run<state><worktrees> // []).first(!*<removed>) {
            {
                with self!runner(%proj, %run) -> $runner {
                    note "Tako server: {%proj<name>}: $id: {$!.message}" unless try { $runner.recover-worktree; True };
                }
            }
        }
        next unless %run<state><run> eq any <running waiting paused>;
        my $runner = self!runner(%proj, %run) // next;
        unless try { $runner.recover; True } {
            note "Tako server: {%proj<name>}: $id: {$!.message}";
            next;
        }
        self!kick(%proj, $id);
    }
}

#| A project as the server uses it: id, name, path (an IO::Path).
sub project(%p --> Hash) { %( id => %p<id>, name => %p<name>, path => %p<path>.IO ) }

#| The project with id `p`, or the first project when `p` is not given;
#| Nil when there is none. The `--repo` project is found without reading
#| the other sources.
method !project(Str $p?) {
    if is-project($!repo) {
        my $real = $!repo.resolve;
        my $id = project-id($real.Str);
        return %( :$id, name => $real.basename, path => $real ) if !$p.defined || $p eq $id;
    }
    my @all = list-projects(serve => $!repo, :$!home);
    my $found = $p.defined ?? @all.first(*<id> eq $p) !! @all.head;
    $found ?? project($found) !! Nil
}

method !load(%proj, Str $id) { load-run(repo => %proj<path>, :$id, :$!home, handles => self!handles) }

#| The handles a .tako file may name (api.md §19.1, §19.9), from E33's
#| memo of the project list: what known-contracts takes as `projects`.
method !handles(--> Hash) { handle-paths($!attention.projects) }

#| A project of the run's `run-started.projects` (api.md §19.2) as
#| `project` gives one: id, name, path. Nil for an unknown handle.
sub other-project(%run, Str $h) {
    my $path = (%run<state><projects> // {}){$h} // return Nil;
    %( id => project-id($path), name => $path.IO.basename, path => $path.IO )
}

#| The `project` a result call names (api.md §19.12: a handle, absent for
#| home), or an error response (it has `bytes`): 400 when not a handle,
#| 404 when the run has no worktree there.
sub result-project(%run, $project) {
    return error(400, 'project must be a handle, like {"project": "shop-web"}.')
        if $project.defined && $project !~~ Str;
    my $k = $project // '';
    return error(404, $project.defined ?? "Run %run<id> has no worktree in $project." !! "Run %run<id> has no worktree; it worked in the main tree.")
        unless (%run<state><worktrees> // []).first({ (.<project> // '') eq $k });
    { project => $project }
}

# --- Connections -------------------------------------------------------------------

method !connection($conn) {
    my $buf = Buf.new;
    my $handled = False;
    my $stream = False;
    react {
        whenever $conn.Supply(:bin) -> $chunk {
            unless $handled {
                $buf.append($chunk);
                with read-request($buf) -> %req {
                    $handled = True;
                    my %r = %req<status> ?? error(%req<status>, %req<error>) !! self!route(%req);
                    CATCH {
                        default {
                            note "Tako server: {%req<method> // ''} {%req<target> // ''}: {.message}";
                            try await $conn.write(error(500, "Tako failed: {.message}")<bytes>);
                            done;
                        }
                    }
                    if %r<sse> -> %sse {
                        $stream = %sse<presence> ?? 'presence' !! 'stream';
                        atomic-inc-fetch(%sse<presence> ?? $!presence !! $!streams);
                        my &pull = %sse<pull>;
                        my sub send(Str $text) {
                            done unless try { await $conn.print($text); True }
                        }
                        # `pull` gives the messages not sent yet, and True
                        # when the stream ends after them.
                        my sub push-new() {
                            my ($texts, $end) = pull();
                            send($_) for @$texts;
                            done if $end;
                        }
                        send("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n"
                             ~ "Cache-Control: no-cache\r\nConnection: keep-alive\r\n\r\n");
                        push-new;
                        if %sse<watch> && %sse<watch>.d { whenever %sse<watch>.watch { push-new } }
                        unless %sse<presence> { whenever Supply.interval($!poll, $!poll) { push-new } }
                        whenever Supply.interval($!ping, $!ping) { send(": ping\n\n") }
                    }
                    else {
                        try await $conn.write(%r<bytes>);
                        # E57's stop, once the answer is out (before `done`, which leaves this block).
                        with %r<after> -> &then { start then() }
                        done;
                    }
                }
            }
            LAST { done }
            QUIT { default { done } }
        }
    }
    atomic-dec-fetch($!presence) if $stream eq 'presence';
    atomic-dec-fetch($!streams)  if $stream eq 'stream';
    $conn.close;
}

#| A complete request from the bytes so far: method, target, headers
#| (lower-case names), body. Nil while incomplete; `status` and `error`
#| when it cannot be read.
sub read-request(Buf $buf) {
    # Bytes, not characters: "\r\n" is a single character in Raku.
    my $end = (0 .. $buf.elems - 4).first({
        $buf[$_] == 13 && $buf[$_ + 1] == 10 && $buf[$_ + 2] == 13 && $buf[$_ + 3] == 10
    });
    without $end {
        return $buf.elems > 65536 ?? { status => 431, error => 'Request headers too large.' } !! Nil;
    }
    my @lines = $buf.subbuf(0, $end).decode('latin-1').split("\r\n");
    my ($method, $target) = @lines.shift.words;
    return { status => 400, error => 'Cannot read the request line.' } unless $method && $target;
    my %headers = @lines.map({ my ($k, $v) = .split(':', 2); $k.trim.lc => ($v // '').trim });
    my $length = %headers<content-length> // '0';
    return { status => 400, error => 'Bad Content-Length.' } unless $length ~~ /^ \d+ $/;
    return %( status => 413, error => "The body is larger than {MAX-BODY div (1024 * 1024)} MiB." )
        if +$length > MAX-BODY;
    return Nil if $buf.elems - ($end + 4) < +$length;
    { :$method, :$target, :%headers, body => $buf.subbuf($end + 4, +$length) }
}

#| The whole lines of FILE from byte OFFSET on, unchanged; OFFSET moves to
#| the byte after the last line break read. A part line is left for later.
sub new-lines(IO::Path $file, Int $offset is rw --> List) {
    my $fh = $file.open(:bin);
    LEAVE { .close with $fh }
    $fh.seek($offset, SeekFromBeginning);
    my $buf = $fh.slurp(:bin);
    return () unless $buf.elems;
    # latin-1: one char per byte, so the index is the byte's. A byte-by-byte
    # walk took 7 s over a 2 MB part line; this takes milliseconds.
    my $last = $buf.decode('latin-1').rindex("\n") // return ();
    $offset += $last + 1;
    my @lines = $buf.subbuf(0, $last).decode('utf8-c8').split("\n");
    @lines.List
}

#| Every line of the log that ends in a line break, unchanged.
sub complete-lines(IO::Path $path --> List) {
    my @lines = $path.slurp(:enc<utf8-c8>).split("\n");
    @lines.pop;     # empty after the last line break, or a line still being written
    @lines.List
}

sub seq-of(Str $line) {
    my $e = try from-json($line);
    $e ~~ Associative && $e<seq> ~~ Int ?? $e<seq> !! Nil
}

#| E58 (api.md §37.2): `retry: 1000` once, then nothing; the connection
#| sends the pings and never ends the stream.
sub presence-pull(--> Callable) {
    my $sent = False;
    sub () { $sent ?? ((), False) !! do { $sent = True; (("retry: 1000\n\n",), False) } }
}

#| E3: the log's lines with `seq` greater than `after`, as SSE messages.
sub events-pull(IO::Path $path, Int $after --> Callable) {
    my $sent = $after;
    my $size = -1;
    sub () {
        return ((), False) unless $path.e && $path.s != $size;
        $size = $path.s;
        my @out;
        for complete-lines($path) -> $line {
            my $seq = seq-of($line) // next;
            next if $seq <= $sent;
            @out.push: "id: $seq\ndata: $line\n\n";
            $sent = $seq;
        }
        (@out, False)
    }
}

#| E12: the stream file's lines after line `after` that show something
#| (live-message), id = line number; ends when the execution no longer
#| runs and every line is sent. `subagents` (`?only=subagents`, api.md
#| §25.7): only the `started` and `ended` messages, with the same ids.
#| Each pull reads only the bytes appended since the last whole line it
#| read (api.md §34.9); a part line waits for its line break.
sub live-pull(IO::Path $file, IO::Path $log, Str $block, Int $exec, Int $after, Bool :$subagents --> Callable) is export {
    my $sent = $after;
    my $read = 0;           # whole lines read so far: the next line's id is $read + 1
    my $offset = 0;         # the byte after the last whole line read
    sub () {
        # Ended first: the runner writes the stream before the end event.
        my @events = read-events($log);
        my $end = live-ended(@events, $block, $exec);
        my @out;
        if $file.e && $file.s > $offset {
            my @turns = turn-starts(@events, $block, $exec);
            for new-lines($file, $offset) -> $line {
                $read++;
                next if $read <= $sent;
                $sent = $read;
                with live-message($line) -> %m {
                    next if $subagents && !(%m<started> || %m<ended>);
                    with turn-of(@turns, $sent) { %m<turn> = $_ }
                    @out.push: "id: $sent\ndata: {to-json(%m, :!pretty, :sorted-keys)}\n\n";
                }
            }
        }
        (@out, $end)
    }
}

#| A chat execution's turn starts, `stream` => `turn`, in order (api.md §9.4).
sub turn-starts(@events, Str $block, Int $exec --> List) {
    @events.grep({ (.<block> // '') eq $block && (.<exec> // 0) == $exec
                   && .<type> eq any(<block-started block-continued>)
                   && (.<turn>:exists) && (.<stream>:exists) })
           .map({ +.<stream> => +.<turn> }).List
}

#| The turn stream line `n` (from 1) belongs to: that of the last start
#| with fewer lines before it. Nil for an execution that is no chat.
sub turn-of(@starts, Int $n) {
    my $turn;
    for @starts { $turn = .value if .key < $n }
    $turn // (@starts ?? @starts.head.value !! Nil)
}

#| Whether the run has ended for E3 and E12: the one rule of runner.md §4
#| (Tako::State::run-ending). E54's `run-rewound` opens it again, so E3
#| reconnects after a rewind instead of answering 204.
sub run-over(@events --> Bool) { run-ending(@events).defined }

#| Whether execution `exec` of `block` no longer runs: the run is over, or
#| the block's last event is not its `block-started` or `block-continued`.
sub live-ended(@events, Str $block, Int $exec --> Bool) {
    return True if run-over(@events);
    my $last = @events.reverse.first({ (.<block> // '') eq $block }) // return True;
    # After Stop the turn still runs until its wait (block-interrupted).
    !($last<type> eq any(<block-started block-continued block-interrupted>) && ($last<exec> // 0) == $exec)
}

#| Percent-decodes S as UTF-8. With `form` (a query string,
#| application/x-www-form-urlencoded) a `+` is a space first; a literal
#| plus comes as `%2B`. Path segments keep `+` as it is.
sub uri-decode(Str $s is copy, Bool :$form --> Str) {
    $s .= subst('+', ' ', :g) if $form;
    return $s unless $s.contains('%');
    my $bytes = Buf.new;
    my $i = 0;
    while $i < $s.chars {
        if $s.substr($i, 1) eq '%' && $s.substr($i + 1, 2) ~~ /^ <xdigit>**2 $/ {
            $bytes.push: :16($s.substr($i + 1, 2));
            $i += 3;
        }
        else { $bytes.append: $s.substr($i, 1).encode('utf8').list; $i++ }
    }
    # Not UTF-8 (`%FF`): kept as sent, so the caller refuses it as it is (a 400, not a 500).
    (try $bytes.decode('utf8')) // $s
}

sub query-param(Str $query, Str $name) {
    for $query.split('&') {
        my ($k, $v) = .split('=', 2);
        return uri-decode($v // '', :form) if uri-decode($k, :form) eq $name;
    }
    Nil
}

# --- Responses ----------------------------------------------------------------------

sub response(Int $status, $body, Str $type --> Hash) {
    my $bytes = $body ~~ Blob ?? $body !! $body.encode('utf8');
    my $head = "HTTP/1.1 $status %STATUS{$status}\r\n"
             ~ ($status == 204 ?? '' !! "Content-Type: $type\r\nContent-Length: {$bytes.elems}\r\n")
             ~ "Connection: close\r\n\r\n";
    { bytes => $head.encode('latin-1') ~ ($status == 204 ?? Blob.new !! $bytes) }
}

#| The headers of every answer that carries a user's or a repository's
#| bytes (ADR-049): never sniffed, never run as a page at Tako's origin.
my constant USER-BYTES = ('X-Content-Type-Options: nosniff', 'Content-Security-Policy: sandbox');

sub json(Int $status, $data --> Hash) {
    response($status, to-json($data, :!pretty, :sorted-keys), 'application/json')
}

sub error(Int $status, Str $message --> Hash) { json($status, { error => $message }) }

# --- Routing ------------------------------------------------------------------------

method !route(%req --> Hash) {
    my $host = %req<headers><host> // '';
    return error(403, 'Tako answers only requests for 127.0.0.1 or localhost.')
        unless $host eq "127.0.0.1:{self.port}" | "localhost:{self.port}";
    # api.md §37.4: a page of another site (CSRF) or a sandboxed frame
    # (`null`). Tako's own page sends its own origin or none (a GET).
    with %req<headers><origin> -> $origin {
        return error(403, 'Tako answers only its own page; a request from another site is refused.')
            unless $origin eq "http://127.0.0.1:{self.port}" | "http://localhost:{self.port}";
    }
    my ($path, $query) = %req<target>.split('?', 2);
    $query //= '';
    my @raw = $path.split('/', :skip-empty);
    return self!static(%req<method>, @raw) unless @raw && @raw[0] eq 'api';
    my @p = @raw[1..*].map(&uri-decode);
    my $method = %req<method>;
    return error(404, 'No such endpoint.') unless @p;
    # /api/runs… is an alias for the first project's runs (api.md §9.1).
    if @p[0] eq 'runs' {
        my %proj = self!project // return error(404, 'There is no project: start Tako in a git repository, '
                                                     ~ 'or add one with POST /api/projects.');
        return self!run-route(%proj, @p[1..*].List, %req, $query);
    }
    if @p[0] eq 'all-runs' {
        return error(404, 'No such endpoint.') unless @p.elems == 1;
        return error(405, 'Use GET.') unless $method eq 'GET';
        my %all = $!attention.all-runs;
        # api.md §26.7: a ticket's title and state from E39's memo; the memo's rows stay as they are.
        %all<projects> = %all<projects>.map({ %( |$_, runs => .<runs>.map({ self!ticket-row($_) }).Array ) }).Array;
        return json(200, %( |%all, usage => self!paced($!attention.usage),
                            daily_budget => read-daily-budget(home => self!home),
                            accounts => self!account-usage, |self!schedule-brief ));
    }
    if @p[0] eq 'linear' {
        if @p.elems == 1 { return $method eq 'GET' ?? self!linear($query) !! error(405, 'Use GET.') }
        return error(404, 'No such endpoint.') unless @p.elems == 2 && @p[1] eq 'key';
        return $method eq 'POST' ?? self!linear-key(%req) !! error(405, 'Use POST.');
    }
    if @p[0] eq 'ticket' {
        return error(404, 'No such endpoint.') unless @p.elems == 1;
        return $method eq 'GET' ?? self!ticket($query) !! error(405, 'Use GET.');
    }
    if @p[0] eq 'jira' {
        return error(404, 'No such endpoint.') unless @p.elems == 2 && @p[1] eq 'key';
        return $method eq 'POST' ?? self!jira-key(%req) !! error(405, 'Use POST.');
    }
    if @p[0] eq 'usage' {
        return error(404, 'No such endpoint.') unless @p.elems == 2 && @p[1] eq any <refresh daily-budget>;
        return error(405, 'Use POST.') unless $method eq 'POST';
        return @p[1] eq 'refresh' ?? self!refresh-usage(%req) !! self!daily-budget(%req);
    }
    if @p[0] eq 'presence' {
        return error(404, 'No such endpoint.') unless @p.elems == 1;
        return error(405, 'Use GET.') unless $method eq 'GET';
        return { sse => { presence => True, pull => presence-pull() } };
    }
    if @p[0] eq 'quit' {
        return error(404, 'No such endpoint.') unless @p.elems == 1;
        return $method eq 'POST' ?? self!quit(%req) !! error(405, 'Use POST.');
    }
    if @p[0] eq 'folders' {
        return error(404, 'No such endpoint.') unless @p.elems == 1;
        return $method eq 'GET' ?? self!folders($query) !! error(405, 'Use GET.');
    }
    if @p[0] eq 'frameworks' {
        return error(404, 'No such endpoint.') unless @p.elems == 1;
        return $method eq 'GET' ?? self!frameworks !! error(405, 'Use GET.');
    }
    return self!snippet-route(@p[1..*].List, %req, $query) if @p[0] eq 'snippets';
    if @p[0] eq 'rules' {
        if @p.elems == 1 {
            return self!rules($query) if $method eq 'GET';
            return self!set-rules(%req) if $method eq 'POST';
            return error(405, 'Use GET or POST.');
        }
        # api.md §41.4 to §41.6: E68, E69, E70.
        my $what = @p[1 .. *].join('/');
        return error(404, 'No such endpoint.')
            unless $what eq 'suggest' | 'musts' || (@p.elems == 4 && @p[1] eq 'musts' && @p[3] eq 'delete');
        return error(405, 'Use POST.') unless $method eq 'POST';
        return self!suggest-must(%req) if $what eq 'suggest';
        return self!save-must(%req) if $what eq 'musts';
        return self!delete-must(@p[2], %req);
    }
    if @p[0] eq 'commands' {
        return error(404, 'No such endpoint.') unless @p.elems == 1;
        return $method eq 'GET' ?? self!commands($query) !! error(405, 'Use GET.');
    }
    # api.md §42.5: E72, E73.
    if @p[0] eq 'statuses' {
        return error(404, 'No such endpoint.') unless @p.elems == 1;
        return self!statuses if $method eq 'GET';
        return self!set-statuses(%req) if $method eq 'POST';
        return error(405, 'Use GET or POST.');
    }
    # api.md §44: E75 to E79.
    return self!schedule-route(@p, %req) if @p[0] eq 'schedules';
    # api.md §45.7: E80 to E82, E85.
    if @p[0] eq 'accounts' {
        if @p.elems == 1 {
            return self!accounts if $method eq 'GET';
            return self!save-account(%req) if $method eq 'POST';
            return error(405, 'Use GET or POST.');
        }
        if @p.elems == 3 && @p[2] eq 'remove' {
            return $method eq 'POST' ?? self!remove-account(@p[1], %req) !! error(405, 'Use POST.');
        }
        return error(404, 'No such endpoint.') unless @p.elems == 2 && @p[1] eq 'check';
        return $method eq 'POST' ?? self!check-accounts(%req) !! error(405, 'Use POST.');
    }
    # api.md §43.6: E74.
    if @p[0] eq 'spend' {
        return error(404, 'No such endpoint.') unless @p.elems == 1;
        return $method eq 'GET' ?? self!spend($query) !! error(405, 'Use GET.');
    }
    return error(404, 'No such endpoint.') unless @p[0] eq 'projects';
    if @p.elems == 1 {
        return self!list-projects if $method eq 'GET';
        return self!add-project(%req) if $method eq 'POST';
        return error(405, 'Use GET or POST.');
    }
    return error(404, 'No such endpoint.') unless @p.elems >= 3 && @p[2] eq any <runs templates framework agents archive hide sessions estimate git account pipelines files>;
    my %proj = self!project(@p[1]) // return error(404, "There is no project {@p[1]}.");
    # api.md §49: E90 to E93 on the project's main folder.
    return self!files-route(%proj, Str, @p[3..*].List, %req, $query) if @p[2] eq 'files';
    # api.md §45.7: E83 and E84.
    if @p[2] eq 'account' {
        return error(404, 'No such endpoint.') unless @p.elems == 3;
        return $method eq 'POST' ?? self!set-project-account(%proj, %req) !! error(405, 'Use POST.');
    }
    if @p[2] eq 'pipelines' {
        # api.md §48.6: E88, E89.
        return error(404, 'No such endpoint.') unless @p.elems == 5 && @p[4] eq any <account priority todos>;
        return error(405, 'Use POST.') unless $method eq 'POST';
        return self!set-pipeline-account(%proj, @p[3], %req) if @p[4] eq 'account';
        return self!pipeline-change(%proj, @p[3], @p[4], %req);
    }
    return self!git-route(%proj, @p[3..*].List, %req, $query) if @p[2] eq 'git';
    if @p[2] eq 'estimate' {
        return error(404, 'No such endpoint.') unless @p.elems == 3;
        return $method eq 'POST' ?? self!estimate(%proj, %req) !! error(405, 'Use POST.');
    }
    if @p[2] eq 'hide' {
        return error(404, 'No such endpoint.') unless @p.elems == 3;
        return $method eq 'POST' ?? self!hide-project(%proj, %req) !! error(405, 'Use POST.');
    }
    if @p[2] eq 'archive' {
        return error(404, 'No such endpoint.') unless @p.elems == 5 && @p[4] eq 'restore';
        return $method eq 'POST' ?? self!restore-template(%proj, @p[3], %req) !! error(405, 'Use POST.');
    }
    if @p[2] eq 'templates' {
        given @p.elems {
            when 3 {
                return self!templates(%proj, $query) if $method eq 'GET';
                return self!new-template(%proj, %req) if $method eq 'POST';
                return error(405, 'Use GET or POST.');
            }
            when 4 { return $method eq 'GET' ?? self!template(%proj, @p[3]) !! error(405, 'Use GET.') }
            when 5 {
                return error(404, 'No such endpoint.') unless @p[4] eq any <edit text archive rename>;
                return error(405, 'Use POST.') unless $method eq 'POST';
                return self!archive-template(%proj, @p[3], %req) if @p[4] eq 'archive';
                return self!rename-template(%proj, @p[3], %req) if @p[4] eq 'rename';
                return @p[4] eq 'edit' ?? self!edit-template(%proj, @p[3], %req) !! self!save-text(%proj, @p[3], %req);
            }
        }
        return error(404, 'No such endpoint.');
    }
    if @p[2] eq 'agents' {
        return error(404, 'No such endpoint.') unless @p.elems == 3;
        return $method eq 'GET' ?? json(200, { agents => agent-details(repo => %proj<path>, :$!home).Array,
                                               projects => self!agent-projects(%proj).Array })
                                !! error(405, 'Use GET.');
    }
    if @p[2] eq 'sessions' {
        if @p.elems == 3 { return $method eq 'GET' ?? self!sessions(%proj, $query) !! error(405, 'Use GET.') }
        return error(404, 'No such endpoint.') unless @p.elems == 5 && @p[4] eq 'import';
        return $method eq 'POST' ?? self!import(%proj, @p[3], %req) !! error(405, 'Use POST.');
    }
    if @p[2] eq 'framework' {
        return error(404, 'No such endpoint.') unless @p.elems == 3;
        return $method eq 'POST' ?? self!set-framework(%proj, %req) !! error(405, 'Use POST.');
    }
    self!run-route(%proj, @p[3..*].List, %req, $query)
}

#| E25 `projects` (api.md §19.9): per other E13 project with a handle and
#| its own `.claude/agents/*.md`, `{id, handle, agents}` (the rows E25
#| gives, its own files only: ~/.claude/agents are in the home list).
method !agent-projects(%proj --> List) {
    my @all = $!attention.projects;
    my %handles = project-handles(@all);
    @all.grep({ .<id> ne %proj<id> && %handles{.<id>}<handle>.defined }).map(-> %p {
        my @agents = agent-details(repo => %p<path>.IO, home => Nil).grep(*<source> eq 'repository');
        @agents ?? %( id => %p<id>, handle => %handles{%p<id>}<handle>, agents => @agents.Array ) !! Empty
    }).List
}

#| E1 to E12 under one project's `runs`; `@p` is the path after it.
method !run-route(%proj, @p, %req, Str $query --> Hash) {
    my $method = %req<method>;
    # api.md §49: E90 to E94 on the run's tree.
    return self!files-route(%proj, @p[0], @p[2..*].List, %req, $query) if @p.elems >= 2 && @p[1] eq 'files';
    given @p.elems {
        when 0 {
            return self!list(%proj, $query) if $method eq 'GET';
            return self!create(%proj, %req) if $method eq 'POST';
            return error(405, 'Use GET or POST.');
        }
        when 1 { return $method eq 'GET' ?? self!show(%proj, @p[0]) !! error(405, 'Use GET.') }
        when 3 {
            if @p[1] eq 'attachments' {
                return $method eq 'GET' ?? self!attachment(%proj, @p[0], @p[2]) !! error(405, 'Use GET.');
            }
        }
        when 4 {
            if @p[1] eq 'blocks' && @p[3] eq any <chat interrupt> {
                return $method eq 'POST' ?? self!chat-command(%proj, @p[0], @p[2], @p[3], %req)
                                         !! error(405, 'Use POST.');
            }
        }
        when 2 {
            if @p[1] eq 'events' {
                return $method eq 'GET' ?? self!events(%proj, @p[0], %req<headers>, $query)
                                        !! error(405, 'Use GET.');
            }
            if @p[1] eq any <start answer pause resume stop> {
                return $method eq 'POST' ?? self!command(%proj, @p[0], @p[1], %req) !! error(405, 'Use POST.');
            }
            if @p[1] eq 'diff' {
                return $method eq 'GET' ?? self!result-diff(%proj, @p[0], $query) !! error(405, 'Use GET.');
            }
            if @p[1] eq 'merge' {
                return self!merge(%proj, @p[0], $method eq 'POST', %req, $query) if $method eq any <GET POST>;
                return error(405, 'Use GET or POST.');
            }
            if @p[1] eq 'discard' {
                return $method eq 'POST' ?? self!discard(%proj, @p[0], %req) !! error(405, 'Use POST.');
            }
            if @p[1] eq 'ticket' {
                return $method eq 'POST' ?? self!run-ticket(%proj, @p[0], %req) !! error(405, 'Use POST.');
            }
            if @p[1] eq 'status' {
                return $method eq 'POST' ?? self!run-status(%proj, @p[0], %req) !! error(405, 'Use POST.');
            }
            # api.md §48.4: E86, E87.
            if @p[1] eq 'priority' {
                return $method eq 'POST' ?? self!run-priority(%proj, @p[0], %req) !! error(405, 'Use POST.');
            }
            if @p[1] eq 'todos' {
                return $method eq 'POST' ?? self!run-todo(%proj, @p[0], %req) !! error(405, 'Use POST.');
            }
            if @p[1] eq 'rename' {
                return $method eq 'POST' ?? self!rename-run(%proj, @p[0], %req) !! error(405, 'Use POST.');
            }
            if @p[1] eq 'rerun' {
                return $method eq 'POST' ?? self!rerun(%proj, @p[0], %req) !! error(405, 'Use POST.');
            }
            if @p[1] eq any <archive restore> {
                return $method eq 'POST' ?? self!archive-run(%proj, @p[0], @p[1] eq 'restore', %req)
                                         !! error(405, 'Use POST.');
            }
        }
        when 5 {
            if @p[1] eq 'blocks' && @p[4] eq any <output diff> {
                return $method eq 'GET' ?? self!block-file(%proj, @p[0], @p[2], @p[3], @p[4], $query)
                                        !! error(405, 'Use GET.');
            }
            if @p[1] eq 'blocks' && @p[4] eq 'live' {
                return $method eq 'GET' ?? self!live(%proj, @p[0], @p[2], @p[3], %req<headers>, $query)
                                        !! error(405, 'Use GET.');
            }
        }
    }
    error(404, 'No such endpoint.')
}

# --- Projects (E13 to E15) ----------------------------------------------------------

#| E13, each project with its `readiness` (api.md §14.2): read from the
#| files here only, not in every lookup of a project. `pages`: how many
#| pages are open (E58 streams, §47.4), which `tako fire` reads.
method !list-projects(--> Hash) {
    my $stamp = $!attention.stamp;
    my @listed = list-projects(serve => $!repo, :$!home);
    $!attention.keep-projects(@listed, $stamp);      # every E13 replaces E33's list
    my @projects = @listed.map({
        %( |$_, readiness => readiness(repo => .<path>.IO, home => self!home, framework => .<framework>) )
    });
    json(200, { projects => @projects.Array, pages => self.presence })
}

#| E14: add a project by path, or several by `paths` (api.md §35.3: all
#| or nothing, one write), then recover the new ones' unfinished runs.
method !add-project(%req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    return error(400, 'Send "path" or "paths", not both.') if ($body<path>:exists) && ($body<paths>:exists);
    my $many = $body<paths>:exists;
    if $many {
        return error(400, "paths must be a list of 1 to $MAX-ADD texts: \{\"paths\": [\"/abs/path\", \"~/dir\"]\}.")
            unless $body<paths> ~~ Positional && 1 <= $body<paths>.elems <= $MAX-ADD
                   && $body<paths>.all ~~ Str && $body<paths>.all.chars;
    }
    else {
        return error(400, 'path must be a text: {"path": "/abs/path"} or {"path": "~/dir"}.')
            unless $body<path> ~~ Str && $body<path>.chars;
    }
    $!lock.protect: {
        my %r = add-projects($many ?? $body<paths>.list !! ($body<path>,), serve => $!repo, :$!home);
        return error(400, $_) with %r<error>;
        self!recover-project(project($_)) for %r<added>.list;
        json(200, $many ?? { projects => %r<projects>.Array } !! { project => %r<projects>[0] })
    }
}

#| E56 (api.md §35.2): the subfolders of one folder, git repos and listed
#| projects (E33's memo, as E25) marked. Writes nothing, runs no git.
method !folders(Str $query --> Hash) {
    my $path = query-param($query, 'path');
    return error(400, 'path is required: /api/folders?path=~/dev') unless $path.defined && $path.chars;
    my %listed = $!attention.projects.map({ .<path> => .<id> });
    my %r = list-folders($path, prefix => query-param($query, 'prefix') // '',
                         repos => (query-param($query, 'repos') // '') eq '1', :%listed, home => self!home);
    return error(400, $_) with %r<error>;
    json(200, { path => %r<path>, more => %r<more>, folders => %r<folders>.Array })
}

#| E34: "Remove from list": the project's id goes on `hidden` in
#| ~/.tako/projects.json; nothing is deleted. Refused for the `--repo`
#| folder and while one of its runs is running, waiting or paused (api.md §9.1).
#| Body `{}` (json-body, api.md §37.4: a cross-site form cannot send it).
method !hide-project(%proj, %req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    $!lock.protect: {
        return error(409, "Tako was started on {%proj<name>} (--repo), so it stays in the list.")
            if is-project($!repo) && project-id($!repo.resolve.Str) eq %proj<id>;
        my @busy = $!attention.busy-ids(%proj<path>.IO);
        return error(409, "{%proj<name>} has runs that are running, waiting or paused ({@busy.join(', ')}). "
                          ~ "Stop them or let them finish, then remove it from the list.") if @busy;
        with hide-project(%proj<id>, :$!home) { return error(500, $_) }
        json(200, { hidden => %proj<id> })
    }
}

#| E36 (api.md §22): the project's Claude Code sessions, newest (last
#| written) first; the newest 50 unless `?all=1`. Each with the runs
#| already imported from it.
method !sessions(%proj, Str $query --> Hash) {
    my $repo = %proj<path>;
    my @files = session-files(:$repo, home => self!home);
    my @shown = (query-param($query, 'all') // '') eq '1' ?? @files !! @files.head(50);
    my %imported = imported-runs($repo);
    json(200, { total => @files.elems, sessions => @shown.map({
        my %s = session-summary($_);
        my $m = %s<message>;
        %( id => %s<id>, short => %s<id>.substr(0, 8), started => %s<started> // Any, updated => %s<updated>,
           message => $m.chars > 120 ?? $m.substr(0, 119) ~ '…' !! $m, calls => %s<calls>,
           imported => (%imported{%s<id>} // []).Array )
    }).Array })
}

#| E37 (api.md §22): what `tako import SESSION --name NAME` does, for one
#| session E36 lists (an exact id; never a path). All or nothing.
method !import(%proj, Str $id, %req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    my $name = $body<name>;
    if $name.defined {
        return error(400, 'name must be a text, like {"name": "fix-the-mail"}, or left out.') unless $name ~~ Str;
        return error(400, "\"$name\" is not a name — use lower-case letters, digits and single hyphens, "
                          ~ "starting with a letter.") unless is-name($name);
        return error(400, '"agents" is the contracts file (.tako/agents.tako); pick another name.')
            if $name eq 'agents';
    }
    my $repo = %proj<path>;
    my $file = session-files(:$repo, home => self!home).first(*.basename eq "$id.jsonl")
        // return error(404, "There is no Claude Code session $id for {%proj<name>}.");
    my %session = read-session($file);
    my $short = $id.substr(0, 8);
    return error(409, "Session $short has no agent calls; there is nothing to import.") unless %session<calls>;
    return error(409, "Session $short has no time stamps; there is nothing to import.") without %session<started>;
    my $n = import-name(%session, $name);
    $!lock.protect: {
        with template-infos(:$repo, :$!home).first(*<name> eq $n) -> %taken {
            return error(409, "There is already a template \"$n\" (%taken<source>). Nothing written; "
                              ~ "choose another name.");
        }
        my %r = import-session(:$repo, home => self!home, :$file, name => $n, :%session);
        CATCH { default { return error(.message.starts-with('Nothing written') ?? 409 !! 500, .message) } }
        return error(409, "Nothing written: {%r<exists>.join(', ')} already exist{%r<exists> == 1 ?? 's' !! ''}. "
                          ~ "Choose another name.") if %r<exists>;
        json(200, %( template => %r<name>, imported => %r<imported>.IO.basename, ready => %r<ready>.IO.basename,
                     calls => %r<calls>, parallels => %r<parallels>, missing => %r<missing> ))
    }
}

#| E24: every framework, read from the files (api.md §12.2).
method !frameworks(--> Hash) {
    json(200, { frameworks => list-frameworks(home => self!home).Array })
}

method !home(--> IO::Path) { ($!home // $*HOME).IO }

# --- Accounts (api.md §45, ADR-044) --------------------------------------------------

#| E80 (api.md §45.7): the registry with `managed` and `login`.
method !accounts(--> Hash) {
    my %reg = read-accounts(home => self!home);
    return error(409, %reg<problem>) if %reg<problem>;
    json(200, { accounts => %reg<accounts>.map({ account-row($_) }).Array })
}

#| E81: adds an account (its folder, mode 0700, then the file) or, with
#| `id`, renames one. Never logs in: that needs a browser and a person.
method !save-account(%req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    with name-problem($body<name>) { return error(400, $_) }
    my $name = $body<name>.trim;
    my $home = self!home;
    $!accounts-lock.protect: {
        my %reg = read-accounts(:$home);
        return error(409, %reg<problem>) if %reg<problem>;
        my @all = %reg<accounts>.list;
        with $body<id> -> $id {
            return error(400, 'id must be the id of an account, like "private".') unless $id ~~ Str;
            my $i = @all.first({ .<id> eq $id }, :k) // return error(404, no-account($id));
            @all[$i] = %( |@all[$i], :$name );
            write-accounts(@all, :$home);
            return json(200, { account => account-row(@all[$i]) });
            CATCH { default { return error(500, "Cannot write {accounts-file($home).Str}: {.message}") } }
        }
        my $id = account-id-from($name, @all».<id>);
        my $dir = account-home($home, $id);
        {
            $dir.mkdir;
            $dir.chmod(0o700) unless $*DISTRO.is-win;
            CATCH { default { return error(500, "Cannot make {$dir.Str}: {.message}") } }
        }
        my %a = |default-account(), :$id, :$name, dir => $dir.absolute, logged_in => False;
        {
            write-accounts((|@all, %a), :$home);
            CATCH { default { return error(500, "Cannot write {accounts-file($home).Str}: {.message}") } }
        }
        json(200, { account => account-row(%a) })
    }
}

#| E85 (api.md §45.7): removes an account's entry from the registry. Its
#| folder (the login) and its usage files stay; projects and pipelines that
#| saved its id keep it, so their runs fail `cannot-start` until it is set
#| again. `default` is Claude Code's own login and is never removed.
method !remove-account(Str $id, %req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    return error(400, 'default is Claude Code\'s own login; it cannot be removed.') if $id eq 'default';
    my $home = self!home;
    $!accounts-lock.protect: {
        my %reg = read-accounts(:$home);
        return error(409, %reg<problem>) if %reg<problem>;
        return error(404, no-account($id)) unless find-account(%reg, $id);
        my @all = %reg<accounts>.grep(*<id> ne $id);
        write-accounts(@all, :$home);
        CATCH { default { return error(500, "Cannot write {accounts-file($home).Str}: {.message}") } }
        json(200, { removed => $id, accounts => @all.map({ account-row($_) }).Array })
    }
}

#| E82: `claude auth status --json` for one account or all, at once, each
#| with its own environment; stores what it says, then answers as E80.
#| A folder Claude Code did not read is `problem` in the answer only.
method !check-accounts(%req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    my $home = self!home;
    my %reg = read-accounts(:$home);
    return error(409, %reg<problem>) if %reg<problem>;
    my $only = $body<id>;
    if $only.defined {
        return error(400, 'id must be the id of an account, like "private".') unless $only ~~ Str;
        return error(404, no-account($only)) unless find-account(%reg, $only);
    }
    my @which = %reg<accounts>.grep({ !$only.defined || .<id> eq $only });
    my %replies = @which.map({ .<id> => start run-auth-status($_, @!claude, :$home) });
    %replies{$_} = await %replies{$_} for %replies.keys;
    my %problems;
    $!accounts-lock.protect: {
        my %now = read-accounts(:$home);
        return error(409, %now<problem>) if %now<problem>;
        my $at = DateTime.now.truncated-to('second').Str;
        my @all = %now<accounts>.map(-> %a {
            with %replies{%a<id>} -> %r {
                %problems{%a<id>} = $_ with folder-problem(%a, %r, :$home);
                checked-account(%a, %r, now => $at)
            }
            else { %a }
        });
        write-accounts(@all, :$home);
        CATCH { default { return error(500, "Cannot write {accounts-file($home).Str}: {.message}") } }
        json(200, { accounts => @all.map({ account-row($_, problem => %problems{.<id>}) }).Array })
    }
}

#| An account id a body or query names (api.md §45.7): Nil when none is
#| given, the id when it is set up, else an error answer (a 400 for an
#| unknown id, a 409 for a broken registry).
method !body-account($id) {
    return Nil without $id;
    return error(400, 'account: the id of an account, like "private".') unless $id ~~ Str && $id.chars;
    return $id if $id eq 'default';
    my %reg = read-accounts(home => self!home);
    return error(409, %reg<problem>) if %reg<problem>;
    find-account(%reg, $id) ?? $id !! error(400, no-account($id))
}

#| The `stages.<block>.account` of a body checked as `body-account` does;
#| an error answer, or Nil.
method !stage-account-refusal($stages) {
    return Nil unless $stages ~~ Associative;
    for $stages.values.grep({ $_ ~~ Associative && (.<account>:exists) && .<account> ~~ Str }) {
        my $a = self!body-account(.<account>);
        return $a if $a ~~ Associative;
    }
    Nil
}

#| api.md §45.2: the account a run of PIPELINE in project PROJ resolves to
#| at start, `{id, from}`: GIVEN, the pipeline's, the project's, default.
method !resolve-run-account(%proj, Str $pipeline, $given --> Hash) {
    resolve-account(:$given, pipeline => pipeline-account(%proj<path>.Str, $pipeline, home => self!home),
                    project => project-account(%proj<path>.Str, home => self!home))
}

#| The project's own account (E83), else `default`.
method !project-account-id(%proj --> Str) { project-account(%proj<path>.Str, home => self!home) // 'default' }

#| What Tako's own small calls in PROJ run on (api.md §45.2): `{id, dir}`
#| of the project's account, or `{error}`.
method !project-launch(%proj --> Hash) { launch-account(self!project-account-id(%proj), home => self!home) }

#| E33 `accounts` (api.md §45.5): each account in registry order with its
#| reading, pace and daily budget; only `default` while the file is broken.
method !account-usage(--> Array) {
    my %reg = read-accounts(home => self!home);
    my @list = %reg<problem> ?? (default-account(),) !! %reg<accounts>.list;
    @list.map(-> %a {
        my $usage = self!paced($!attention.usage(%a<id>), %a<id>);
        %( id => %a<id>, name => %a<name>, plan => %a<plan> // Any, managed => is-managed(%a),
           logged_in => so(%a<logged_in>), :$usage, pace => ($usage ?? $usage<pace> !! Any),
           daily_budget => read-daily-budget(home => self!home, account => %a<id>) )
    }).Array
}

#| E66 `account` (api.md §45.9): `{id, name, plan, org, managed}` of ID.
method !rules-account(Str $id --> Hash) {
    my %reg = read-accounts(home => self!home);
    my %a = find-account(%reg, $id) // %( |default-account(), :$id, name => $id );
    %( id => %a<id>, name => %a<name>, plan => %a<plan> // Any, org => %a<org> // Any, managed => is-managed(%a) )
}

# --- Rules (api.md §40, ADR-039) ------------------------------------------------------

#| E66: what is in force. Without `run`: the switches a new run in
#| `project` would get now and its main folder's configured rows; without
#| `project` too: the personal switches. With `run`: its frozen `rules`,
#| its record's rows and `instructions.jsonl`.
method !rules(Str $query --> Hash) {
    my $project = query-param($query, 'project');
    my $id = query-param($query, 'run');
    my $home = self!home;
    my $has-project = $project.defined && $project.chars;
    return error(400, 'run needs project: the id E13 gives.') if $id.defined && $id.chars && !$has-project;
    my %proj;
    if $has-project {
        %proj = self!project($project) // return error(404, "There is no project $project.");
    }
    my $main = %proj ?? %proj<path>.IO !! IO::Path;
    my %live = resolve-switches(:$main, :$home);
    unless $id.defined && $id.chars {
        my @read = %proj ?? configured-rows(:$main, :$home, switches => %live<switches>)<read>.list !! ();
        # §40.5: neither project nor run gives only the switch rows.
        my @musts = %proj ?? %live<musts>.list !! ();
        my ($rows, $cut) = cut-rows(rule-rows(switches => %live<switches>, :@read, files => Nil, :$home, :$main,
                                              perl => perl-found(), :@musts, allow => %live<allow>));
        # api.md §45.9: the project's resolved account, and its managed row.
        my %acct = self!rules-account(%proj ?? self!project-account-id(%proj) !! 'default');
        return json(200, { switches => with-caveat-on(%live<switches>, %live<allow>), frozen => False, stage_count => Any,
                           rules => [|managed-rows((%acct,), {}), |$rows], :$cut, account => %acct,
                           not_in_force => not-in-force(Nil).Array, problem => %live<problem> });
    }
    my %run = self!load(%proj, $id) // return no-run($id);
    my @events = %run<events>.list;
    my %started = (@events.first({ (.<type> // '') eq 'run-started' }) // {}).Hash;
    my $frozen = %started<rules> ~~ Associative ?? %started<rules> !! Nil;
    my @trees = $main, |@events.grep({ (.<type> // '') eq 'worktree-created' && .<path> ~~ Str }).map(*<path>.IO);
    my @record = record-rows(%run<graph> // {}, %run<state>, @events, read-loaded(%run<dir>.add('instructions.jsonl')),
                             :$home, :@trees);
    # A switch the run did not record (it started before §41) was off.
    my %switches = $frozen
        ?? @SWITCHES.map({ $_ => ($frozen{$_} ~~ Associative ?? %( on => so $frozen{$_}<on>, from => $frozen{$_}<from> // 'default' )
                                                              !! { on => False, from => 'default' }) }).Hash
        !! @SWITCHES.map({ $_ => { on => False, from => 'default' } }).Hash;
    my @musts = $frozen && $frozen<musts> ~~ Positional ?? $frozen<musts>.grep({ !must-problem($_) }) !! ();
    my $allow = $frozen && $frozen<sandbox> ~~ Associative ?? $frozen<sandbox><allow> !! Nil;
    my ($rows, $cut) = cut-rows(rule-rows(switches => ($frozen ?? %switches !! Nil),
                                          read => ($frozen ?? ($frozen<read> // []).list !! ()),
                                          files => ($frozen ?? ($frozen<files> // {}) !! Nil), :@record, :$home, :$main,
                                          perl => !($frozen && ($frozen<perl> // True) === False), :@musts, :$allow,
                                          context => run-context(%run<graph> // {}, @events)));
    # caveat_on: the run's own lists when it ran with the sandbox, else what turning it on gives now.
    # api.md §45.9: the run's account, and one managed row per managed account it uses.
    my %acct = self!rules-account((%started<account> // {})<id> // 'default');
    my %uses = run-accounts(%run<graph> // {}, %started, blocks => (%run<state><blocks> // {}));
    my @accts = %uses.keys.sort.map({ $_ eq %acct<id> ?? %acct !! self!rules-account($_) });
    json(200, { switches => with-caveat-on(%switches, $allow // %live<allow>), frozen => so($frozen), account => %acct,
                stage_count => stage-count(%run<graph> // {}, @events), rules => [|managed-rows(@accts, %uses), |$rows],
                cut => so($cut || ($frozen && $frozen<cut>)),
                not_in_force => not-in-force(%started<framework>).Array, problem => %live<problem> })
}

#| E66's `switches` with `sandbox.caveat_on` (api.md §41.7): the caveat
#| the sandbox row has when on, on or off.
sub with-caveat-on(%switches, $allow --> Hash) {
    %( |%switches, sandbox => %( |(%switches<sandbox> // { on => False, from => 'default' }),
                                 caveat_on => sandbox-caveat($allow) ) )
}

#| E67: sets or removes switches in `~/.tako/rules.json` (`mine`) or the
#| project's main folder (`project`), under the server lock; answers the
#| switches as they now resolve. A started run keeps its frozen ones.
method !set-rules(%req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    my $scope = $body<scope>;
    return error(400, 'scope must be mine or project.') unless $scope ~~ Str && $scope eq any <mine project>;
    with rules-body-problem($body) { return error(400, $_) }
    my $project = $body<project>;
    return error(400, 'project is required for project rules: the id E13 gives.')
        if $scope eq 'project' && !($project ~~ Str && $project.chars);
    return error(400, 'project must be the id E13 gives.') if $project.defined && $project !~~ Str;
    my %proj;
    if $project ~~ Str && $project.chars {
        %proj = self!project($project) // return error(404, "There is no project $project.");
    }
    my $home = self!home;
    my $main = %proj ?? %proj<path>.IO !! IO::Path;
    my %changes = @SWITCHES.grep({ $body{$_}:exists }).map({ $_ => $body{$_} });
    $!lock.protect: {
        ignore-runs($main) if $scope eq 'project';     # .tako/ as a run makes it (Runner.rakumod ignore-runs)
        my $file = rules-path($scope, :$home, :$main);
        with rules-file-broken($file) { return error(409, $_) }
        write-rules($file, %changes);
    }
    json(200, { switches => resolve-switches(:$main, :$home)<switches> })
}

#| The project of an E67, E69 or E70 body: `scope` `mine` or `project`
#| (then `project`, an E13 id, is required). `{scope, proj, main}`, or an
#| error answer in `error`.
method !rules-scope($body --> Hash) {
    my $scope = $body<scope>;
    return %( error => error(400, 'scope must be mine or project.') )
        unless $scope ~~ Str && $scope eq any <mine project>;
    my $project = $body<project>;
    return %( error => error(400, 'project is required for project rules: the id E13 gives.') )
        if $scope eq 'project' && !($project ~~ Str && $project.chars);
    return %( error => error(400, 'project must be the id E13 gives.') ) if $project.defined && $project !~~ Str;
    my %proj;
    if $project ~~ Str && $project.chars {
        %proj = self!project($project) // return %( error => error(404, "There is no project $project.") );
    }
    %( :$scope, :%proj, main => (%proj ?? %proj<path>.IO !! IO::Path) )
}

#| E68 (api.md §41.4): pre-picks a template for a line with one cheap
#| Claude call. Always 200 once the body is right: a missing Claude Code
#| or a failed call is `suggestion: null` with `why`.
method !suggest-must(%req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    my $text = $body<text>;
    return error(400, 'text is the line to enforce: 1 to 500 characters.')
        unless $text ~~ Str && $text.trim.chars && $text.chars <= 500;
    my $project = $body<project>;
    return error(400, 'project must be the id E13 gives.') if $project.defined && $project !~~ Str;
    my %proj;
    if $project ~~ Str && $project.chars {
        %proj = self!project($project) // return error(404, "There is no project $project.");
    }
    my $home = self!home;
    my %settings = attribution-settings(resolve-switches(main => (%proj ?? %proj<path>.IO !! IO::Path), :$home)<switches>);
    # api.md §45.2: the project's account, else default.
    my %account = %proj ?? self!project-launch(%proj) !! %( id => 'default' );
    return error(409, %account<error>) if %account<error>;
    json(200, suggest-must(@!claude, $text.trim, :$home, :%settings, :%account))
}

my constant MUST-KEYS = <scope project template value from dry_run>;

#| E69 (api.md §41.5): previews a must (`dry_run: true`) or writes it to
#| the file of `scope` (201). The sentences are the server's; the same
#| template and value already in that file is `duplicate`, nothing written.
method !save-must(%req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    return error(400, "A must takes {MUST-KEYS.join(', ')}.") if $body.keys.grep({ $_ ∉ MUST-KEYS });
    my %s = self!rules-scope($body);
    return %s<error> if %s<error>;
    with must-value-problem($body<template>, $body<value>) { return error(400, $_) }
    return error(400, 'from is the line the must is made from, or null.') if $body<from>.defined && $body<from> !~~ Str;
    return error(400, 'dry_run is true or false.') if ($body<dry_run>:exists) && $body<dry_run> !~~ Bool;
    my $home = self!home;
    my $main = %s<main>;
    my %must = template => $body<template>, value => normal-value($body<template>, $body<value>),
               from => must-from($body<from>);
    my %live = resolve-switches(:$main, :$home);
    # §41.5: the limit names the project only for scope project.
    my %words = must-preview(%must, sandbox => so(%live<switches><sandbox><on>),
                             project => (%s<scope> eq 'project' ?? %s<proj><name> !! Nil));
    my $file = rules-path(%s<scope>, :$home, :$main);
    my sub answer($id, Bool $duplicate) {
        %( must => %( id => $id, |%must, scope => %s<scope> ), |%words, :$duplicate )
    }
    if $body<dry_run> {
        my $id = find-must($file, %must<template>, %must<value>);
        return json(200, answer(Nil, $id.defined));
    }
    $!lock.protect: {
        with rules-file-broken($file) { return error(409, $_) }
        with find-must($file, %must<template>, %must<value>) { return json(200, answer($_, True)) }
        return error(400, TOO-MANY-MUSTS) if read-rules($file)<musts>.elems >= MAX-MUSTS;
        ignore-runs($main) if %s<scope> eq 'project';     # .tako/ as a run makes it
        json(201, answer(add-must($file, %must), False))
    }
}

#| E70 (api.md §41.6): takes a must out of the file of `scope`. Started
#| runs keep it; the next run or chat does not get it.
method !delete-must(Str $id, %req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    my %s = self!rules-scope($body);
    return %s<error> if %s<error>;
    my $file = rules-path(%s<scope>, home => self!home, main => %s<main>);
    $!lock.protect: {
        with rules-file-broken($file) { return error(409, $_) }
        return error(404, "There is no must $id in {%s<scope> eq 'mine' ?? '~/.tako/rules.json' !! '.tako/rules.json'}.")
            unless $id ~~ / ^ 'm-' <xdigit> ** 4 $ / && remove-must($file, $id);
    }
    json(200, { deleted => $id })
}

# --- Snippets and commands (api.md §39, ADR-038) ------------------------------------

#| E59 to E64. `scope` is `mine` or `project`; `project` (an E13 id) comes in
#| the query for GETs and in the body for POSTs. No path crosses the API.
method !snippet-route(@p, %req, Str $query --> Hash) {
    my $method = %req<method>;
    if !@p {
        return $method eq 'GET' ?? self!snippets($query) !! error(405, 'Use GET.');
    }
    my $scope = @p[0];
    return error(400, 'scope must be mine or project.') unless $scope eq any <mine project>;
    given @p.elems {
        when 1 { return $method eq 'POST' ?? self!new-snippet($scope, %req) !! error(405, 'Use POST.') }
        when 2 {
            return self!snippet($scope, @p[1], $query) if $method eq 'GET';
            return self!edit-snippet($scope, @p[1], %req) if $method eq 'POST';
            return error(405, 'Use GET or POST.');
        }
        when 3 {
            return error(404, 'No such endpoint.') unless @p[2] eq any <rename delete>;
            return error(405, 'Use POST.') unless $method eq 'POST';
            return @p[2] eq 'rename' ?? self!rename-snippet($scope, @p[1], %req) !! self!delete-snippet($scope, @p[1], %req);
        }
    }
    error(404, 'No such endpoint.')
}

#| The folder of `scope`, or an error response (it has `bytes`). A project
#| scope needs `project`: its main folder from the project list, never a
#| run's worktree (§39.1).
method !snippet-dir(Str $scope, $project) {
    return snippets-dir('mine', home => self!home) if $scope eq 'mine';
    return error(400, 'project is required for project snippets: the id E13 gives.')
        unless $project ~~ Str && $project.chars;
    my %proj = self!project($project) // return error(404, "There is no project $project.");
    snippets-dir('project', home => self!home, main => %proj<path>)
}

#| The body of a snippet POST and its folder, or an error response.
method !snippet-body(Str $scope, %req --> List) {
    my $body = json-body(%req);
    return ($body,) if $body<bytes>:exists;
    my $dir = self!snippet-dir($scope, $body<project>);
    return ($dir,) if $dir ~~ Hash;
    # §39.1: a committed link must not make a project write land elsewhere.
    return (error(409, "This project's .tako/snippets is a link to outside the project; "
                       ~ 'Tako writes project snippets only inside it.'),)
        if $scope eq 'project' && !inside($dir, $dir.parent.parent);
    ($body, $dir)
}

#| Where E62 and E63 write: a personal snippet through its link (dotfiles
#| keep it), a project snippet as it is (its links stay inside, §39.1).
sub target(Str $scope, IO::Path $file --> IO::Path) { $scope eq 'mine' ?? $file.resolve !! $file }

sub no-snippet(Str $name --> Hash) { error(404, "There is no snippet $name.") }

#| The file a snippet would be after the write, or a `413`.
sub too-big(Blob $bytes) {
    $bytes.elems > MAX-SNIPPET
        ?? error(413, "A snippet holds at most 64 KB; this one has {$bytes.elems} bytes.") !! Nil
}

#| The first project write makes `.tako/` as a run does (Runner.rakumod
#| `ignore-runs`), so its .gitignore exists before `snippets/` does.
method !snippet-folder(Str $scope, IO::Path $dir) {
    ignore-runs($dir.parent.parent) if $scope eq 'project' && !$dir.d;
}

#| E59.
method !snippets(Str $query --> Hash) {
    my $project = query-param($query, 'project');
    my (@all, @skipped);
    my %folders = mine => '~/.tako/snippets', project => Nil;
    my %mine = folder-snippets(snippets-dir('mine', home => self!home), 'mine');
    if $project.defined && $project.chars {
        my $dir = self!snippet-dir('project', $project);
        return $dir if $dir ~~ Hash;
        my %p = folder-snippets($dir, 'project');
        @all.append: %p<snippets>.list; @skipped.append: %p<skipped>.list;
        %folders<project> = $dir.absolute;
    }
    @all.append: %mine<snippets>.list; @skipped.append: %mine<skipped>.list;
    json(200, { snippets => search-snippets(@all, query-param($query, 'q')).Array,
                folders => %folders, skipped => @skipped })
}

#| E60.
method !snippet(Str $scope, Str $name, Str $query --> Hash) {
    my $dir = self!snippet-dir($scope, query-param($query, 'project'));
    return $dir if $dir ~~ Hash;
    my %s = find-snippet($dir, $scope, $name) // return no-snippet($name);
    return error(404, "Snippet $name cannot be read: %s<why>") if %s<why>;
    json(200, %s)
}

#| E61: the name made from the title; `409` when it is taken in any case.
method !new-snippet(Str $scope, %req --> Hash) {
    my ($body, $dir) = self!snippet-body($scope, %req);
    return $body if $body<bytes>:exists;
    with title-problem($body<title>) { return error(400, $_) }
    with text-problem($body<text>) { return error(400, $_) }
    my $title = $body<title>.trim;
    # 413 before naming: name-from-title takes seconds per MB of title.
    my $bytes = snippet-bytes($title, $body<text>);
    with too-big($bytes) { return $_ }
    my $name = name-from-title($title);
    return error(400, 'The title must have a letter or digit to make a file name from.') unless $name.chars;
    $!lock.protect: {
        with snippet-file($dir, $name) {
            return error(409, "There is a snippet {.basename.subst(/ '.md' $ /, '')} already; choose another title.")
        }
        self!snippet-folder($scope, $dir);
        write-snippet($dir.add("$name.md"), $bytes);
        json(201, find-snippet($dir, $scope, $name))
    }
}

#| E62: the text replaced, the title kept, if `version` still matches.
method !edit-snippet(Str $scope, Str $name, %req --> Hash) {
    my ($body, $dir) = self!snippet-body($scope, %req);
    return $body if $body<bytes>:exists;
    with text-problem($body<text>) { return error(400, $_) }
    return error(400, 'version must be the version E60 gave, like "sha256:7a01…".')
        unless $body<version> ~~ Str && $body<version>.starts-with('sha256:');
    $!lock.protect: {
        my $file = snippet-file($dir, $name) // return no-snippet($name);
        my %now = find-snippet($dir, $scope, $name);
        return error(409, "Snippet $name cannot be read: %now<why>") if %now<why>;
        return json(409, { error => "%now<title> changed on disk since you opened it.", snippet => %now })
            if %now<version> ne $body<version>;
        my $bytes = snippet-bytes(%now<title>, $body<text>);
        with too-big($bytes) { return $_ }
        write-snippet(target($scope, $file), $bytes);
        json(200, find-snippet($dir, $scope, %now<name>))
    }
}

#| E63: the first line rewritten, then the file renamed to the name the new
#| title makes (`:createonly`); the same name again: only the line.
method !rename-snippet(Str $scope, Str $name, %req --> Hash) {
    my ($body, $dir) = self!snippet-body($scope, %req);
    return $body if $body<bytes>:exists;
    with title-problem($body<title>) { return error(400, $_) }
    my $title = $body<title>.trim;
    # A title over the cap on its own: 413 before naming (seconds per MB).
    with too-big(snippet-bytes($title, '')) { return $_ }
    my $new = name-from-title($title);
    return error(400, 'The title must have a letter or digit to make a file name from.') unless $new.chars;
    $!lock.protect: {
        my $file = snippet-file($dir, $name) // return no-snippet($name);
        my %now = find-snippet($dir, $scope, $name);
        return error(409, "Snippet $name cannot be read: %now<why>") if %now<why>;
        my $same = $new.fc eq %now<name>.fc;
        unless $same {
            with snippet-file($dir, $new) {
                return error(409, "There is a snippet {.basename.subst(/ '.md' $ /, '')} already; choose another title.")
            }
        }
        my $bytes = snippet-bytes($title, %now<text>);
        with too-big($bytes) { return $_ }
        write-snippet(target($scope, $file), $bytes);
        return json(200, find-snippet($dir, $scope, %now<name>)) if $same;
        $file.rename($dir.add("$new.md"), :createonly);
        json(200, find-snippet($dir, $scope, $new))
    }
}

#| E64: the file deleted; no undo.
method !delete-snippet(Str $scope, Str $name, %req --> Hash) {
    my ($body, $dir) = self!snippet-body($scope, %req);
    return $body if $body<bytes>:exists;
    $!lock.protect: {
        my $file = snippet-file($dir, $name) // return no-snippet($name);
        $file.unlink;
        json(200, { deleted => $file.basename.subst(/ '.md' $ /, '') })
    }
}

#| E65 (§39.3): what a chat there can run. The tree is the run's worktree
#| when `run` is given and it has one, else the main folder; user skills
#| when the run's frozen framework (else the project's, E23) has them.
method !commands(Str $query --> Hash) {
    my $project = query-param($query, 'project');
    return error(400, 'project is required: /api/commands?project=<id>.') unless $project.defined && $project.chars;
    my %proj = self!project($project) // return error(404, "There is no project $project.");
    my $tree = %proj<path>;
    my Bool $user-skills;
    with query-param($query, 'run') -> $id {
        my %run = self!load(%proj, $id) // return no-run($id);
        with (%run<state><worktree> // {})<path> { $tree = .IO if .IO.d }
        my $fw = ((%run<events> // []).first({ .<type> eq 'run-started' }) // {})<framework>;
        $user-skills = $fw ~~ Associative ?? so $fw<user_skills> !! so %LEGACY<user_skills>;
    }
    else {
        my $fw = find-framework(project-framework(%proj<path>.Str, :$!home), home => self!home) // {};
        $user-skills = so $fw<user_skills>;
    }
    json(200, { commands => list-commands(:$tree, home => self!home, :$user-skills).Array })
}

#| E35 (api.md §20, §31.2): `claude -p "/usage"` in `~/.tako/tmp/usage`,
#| free; its reading goes to `~/.tako/usage.json` and is returned as
#| `{usage, refreshed}`. `{}`: the button, which falls back to the haiku
#| call (about $0.002), 409 while a refresh runs, 500 in plain words when
#| Claude Code is missing or gives no reading. `{"max_age": s}`: a poll,
#| never 409 and never the fallback; it calls only when the reading is
#| older than `max_age`, no refresh runs and no back-off holds (30 min
#| after a read without numbers, in memory).
method !refresh-usage(%req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    # api.md §45.5: E35 answers for one account; absent: default.
    my $given = self!body-account($body<account>);
    return $given if $given ~~ Associative;
    my $id = $given // 'default';
    my %a = launch-account($id, home => self!home);
    return error(409, %a<error>) if %a<error>;
    return self!refresh-call(%a) unless $body<max_age>:exists;
    my $age = $body<max_age>;
    return error(400, 'max_age: seconds between 60 and 3600, e.g. 300.')
        unless $age ~~ Int && $age !~~ Bool && 60 <= $age <= 3600;
    my &kept = -> $why, *%more { json(200, %( account => $id, usage => self!paced(read-usage(home => self!home, account => $id), $id),
                                               refreshed => False, :$why, |%more )) };
    with read-usage(home => self!home, account => $id) -> $u {
        my $seen = try DateTime.new($u<seen_at> // '');
        return kept('fresh') if $seen && now - $seen.Instant < $age;
    }
    with $!refresh-lock.protect({ %!backoff{$id} }) -> $until {
        return kept('backoff', retry_at => DateTime.new($until, timezone => $*TZ).truncated-to('second').Str)
            if now < $until;
    }
    return kept('busy') unless self!take-refresh($id);
    # A LEAVE fires on every exit of its block, reached or not: in the
    # method it would drop another request's flag on a fresh/busy return.
    my %r = do { LEAVE { self!give-refresh($id) }; usage-refresh(@!claude, home => self!home, :!fallback, account => %a) };
    return error(500, %r<error>) if %r<missing>;
    if %r<error> {
        $!refresh-lock.protect({ %!backoff{$id} = now + 1800 });
        return kept('failed');
    }
    $!refresh-lock.protect({ %!backoff{$id}:delete });
    json(200, { account => $id, usage => self!paced(%r<usage>, $id), :refreshed })
}

#| E35's flag for one account (api.md §31.2, §45.5): True when taken.
method !take-refresh(Str $id --> Bool) {
    $!refresh-lock.protect: { return False if %!refreshing{$id}; %!refreshing{$id} = True }
}

method !give-refresh(Str $id) { $!refresh-lock.protect({ %!refreshing{$id}:delete }) }

#| E35's button: 409 while a refresh runs for the account; else takes the
#| flag and gives it back however the call ends.
method !refresh-call(%a --> Hash) {
    my $id = %a<id>;
    return error(409, 'A usage refresh is already running. Wait for it to finish.')
        unless self!take-refresh($id);
    my %r = do { LEAVE { self!give-refresh($id) }; usage-refresh(@!claude, home => self!home, account => %a) };
    return error(500, %r<error>) if %r<error>;
    $!refresh-lock.protect({ %!backoff{$id}:delete });    # api.md §31.2: numbers again, polls may read again
    json(200, { account => $id, usage => self!paced(%r<usage>, $id), :refreshed })
}

#| A reading with its `pace` (api.md §32.4) at the clock's now, from the
#| daily budget's days; Nil stays Nil. The reading itself is not changed.
method !paced($u, $account? ) {
    return Nil unless $u.defined && $u ~~ Associative;
    %( |$u, pace => pace($u, read-daily-budget(home => self!home, :$account)<days>.list, &!clock()) )
}

#| E55 (api.md §32.4): saves `~/.tako/daily-budget.json`; both keys
#| required. It takes effect at the next check and resumes nothing.
method !daily-budget(%req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    # api.md §45.6: one setting per account; absent: default.
    my $account = self!body-account($body<account>);
    return $account if $account ~~ Associative;
    with daily-budget-problem($body) { return error(400, $_) }
    my %b = try save-daily-budget($body, home => self!home, :$account);
    return error(500, "Cannot save {daily-budget-file(self!home).Str}: {$!.message}") unless %b;
    json(200, { daily_budget => %b, |(:$account with $account) })
}

#| The 409 of E11 and E4 while the week is ahead of its pace in `pause`
#| mode (api.md §32.5), or Nil: never for a body with `daily_budget:
#| false`, never for a pipeline of chats only (`solo`). The reading as it
#| is: no call in a request.
method !daily-refusal(%graph, $body, Str $account = 'default' --> Hash) {
    return Nil if ($body<daily_budget> // True) === False || chats-only(%graph);
    with self!daily-words($account) -> $error { return json(409, { :$error, code => 'daily_budget' }) }
    Nil
}

#| The text of that 409 while the daily budget pauses new runs, else Nil
#| (E79 skips a fire with it, api.md §44.4).
method !daily-words(Str $account = 'default' --> Str) {
    my %b = read-daily-budget(home => self!home, :$account);
    return Nil unless %b<mode> eq 'pause';
    my $u = read-usage(home => self!home, :$account);
    my $now = &!clock();
    my $pace = pace($u, %b<days>.list, $now);
    return Nil unless pace-ahead($u, $pace);
    "{ahead-words($u, $pace)} New runs wait until {when-words(pace-resumes($pace), $now)}, or start anyway."
}

#| Why a body's `daily_budget` (E4, E11, api.md §32.5) cannot be used, or Nil.
sub daily-flag-problem($body --> Str) {
    return Nil unless $body ~~ Associative && ($body<daily_budget>:exists);
    $body<daily_budget> ~~ Bool ?? Nil !! 'daily_budget: false starts the run anyway, e.g. {"daily_budget": false}.'
}

#| Whether every stage of a graph (nested ones too) is a chat: Just Claude.
sub chats-only(%graph --> Bool) {
    my @stages = graph-index(%graph).values.map(*<node>).grep(*<kind> eq 'stage');
    so @stages && !@stages.first({ !.<interactive> }).defined
}

#| E38 (api.md §23.3): the rough cost of a run of `template` with the body's
#| agent parameters and `skipped`, from every project's logs (hidden ones
#| too) and `~/.tako/usage.jsonl`. Writes nothing, runs no checks.
method !estimate(%proj, %req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    my $name = $body<template>;
    return error(400, 'template must be the name of a template, like {"template": "solo"}.')
        unless $name ~~ Str && $name.chars;
    with body-refusal($body) { return $_ }
    my $repo = %proj<path>;
    my @lookup = template-lookup(:$repo, :$!home);
    with @lookup.first({ $_ ~~ Tako::Runs::Broken ?? $name ∈ .names !! .pipeline.name eq $name }) {
        if $_ ~~ Tako::Runs::Broken {
            my $at = .line.defined ?? " (line {.line})" !! '';
            return error(400, "The template \"$name\" does not parse$at — fix it in the builder's Text.");
        }
    }
    my @templates = @lookup.grep(Tako::Runs::Template);
    my $t = @templates.first(*.pipeline.name eq $name)
        // return error(400, "There is no template \"$name\" in {%proj<name>}.");
    # The blocks E11 would freeze: the template and every pipeline it uses.
    my $p = parse-text($t.text, file => $t.file, known => %(), library => @templates».pipeline).pipeline($name);
    my %graph = ($p // $t.pipeline).data;
    # api.md §45.6: the run's account as E11 would resolve it, and `stages` accounts.
    my $given = self!body-account($body<account>);
    return $given if $given ~~ Associative;
    my $stages = $body<stages>;
    if $stages.defined { with stages-problem(%graph, $stages) { return error(400, $_) } }
    my %stage-accounts;
    for ($stages // {}).pairs.grep({ .value ~~ Associative && (.value<account>:exists) }) {
        my $a = self!body-account(.value<account>);
        return $a if $a ~~ Associative;
        %stage-accounts{.key} = $a;
    }
    my $account = self!resolve-run-account(%proj, $name, $given)<id>;
    my $stamp = $!attention.stamp<text>;
    my @paths = $!estimate.projects($stamp, { list-projects(serve => $!repo, :$!home, :brief, :hidden) });
    json(200, estimate(%graph, parameters => ($body<parameters> // {}).Hash,
                       skipped => ($body<skipped> // []).list, runs => $!estimate.runs(@paths),
                       here => $repo.Str, handles => self!handles,
                       per-dollar => $!estimate.per-dollar($account), template => $name,
                       defaults => self!stage-defaults($repo), :$account, :%stage-accounts,
                       per-dollar-of => -> $a { $!estimate.per-dollar($a) }))
}

#| E74 (api.md §43.6): Tako's spend per project and per agent in `range`
#| (`week` when not given), from every project's logs (hidden ones too, as
#| E38) and their stream files. Writes nothing.
method !spend(Str $query --> Hash) {
    my $range = query-param($query, 'range') // 'week';
    return error(400, 'range: one of week, today, 30d, all.') unless $range ∈ @Tako::Spend::RANGES;
    # api.md §45.6: one account's spend; absent: default.
    my $account = self!body-account(query-param($query, 'account'));
    return $account if $account ~~ Associative;
    my $stamp = $!attention.stamp<text>;
    my @paths = $!estimate.projects($stamp, { list-projects(serve => $!repo, :$!home, :brief, :hidden) });
    json(200, $!spend.spend($range, @paths, now => &!clock(), account => $account // 'default'))
}

#| api.md §24.2: what rows 4 and 5 of §24.1 give a performer, for E38's
#| rows: `h/name` is read from the main tree of the project `h` names.
method !stage-defaults(IO::Path $repo --> Callable) {
    my %handles = self!handles;
    -> Str $performer {
        my ($place, $agent) = $repo, $performer;
        if $performer.contains('/') && !$performer.starts-with('/') {
            my ($h, $bare) = $performer.split('/', 2);
            my $path = %handles{$h};
            ($place, $agent) = ($path ~~ Str ?? $path.IO !! $repo), $bare;
        }
        %( model  => stage-model($agent || 'claude', default => 'sonnet', repo => $place, home => self!home),
           effort => $agent ?? stage-effort($agent, repo => $place, home => self!home) !! Nil )
    }
}

#| E23: the project's default framework, kept in ~/.tako/projects.json.
method !set-framework(%proj, %req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    my $name = $body<framework>;
    return error(400, 'framework must be the name of a framework, like {"framework": "full"}.')
        unless $name ~~ Str && $name.chars;
    $!lock.protect: {
        with framework-refusal($name, home => self!home) { return error(400, $_) }
        with set-project-framework(%proj<path>.Str, $name, :$!home) { return error(500, $_) }
        my %p = list-projects(serve => $!repo, :$!home).first(*<id> eq %proj<id>)
            // return error(404, "There is no project {%proj<id>}.");
        json(200, { project => %p })
    }
}

#| E83 (api.md §45.7): the project's own account in ~/.tako/projects.json;
#| `null` clears it. Answers the project as E13 lists it.
method !set-project-account(%proj, %req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    return error(400, 'account: the id of an account, or null to clear it, like {"account": "private"}.')
        unless $body<account>:exists;
    my $id = self!body-account($body<account>);
    return $id if $id ~~ Associative;
    $!lock.protect: {
        with set-project-account(%proj<path>.Str, $id, :$!home) { return error(500, $_) }
        my %p = list-projects(serve => $!repo, :$!home).first(*<id> eq %proj<id>)
            // return error(404, "There is no project {%proj<id>}.");
        json(200, { project => %p })
    }
}

#| E84 (api.md §45.7): a pipeline's saved account in ~/.tako/projects.json
#| `pipeline_accounts`; `null` clears it. NAME is any pipeline the project
#| can list, shipped ones included.
method !set-pipeline-account(%proj, Str $name, %req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    return error(400, 'account: the id of an account, or null to clear it, like {"account": "default"}.')
        unless $body<account>:exists;
    my $id = self!body-account($body<account>);
    return $id if $id ~~ Associative;
    return error(404, "There is no pipeline \"$name\" in {%proj<name>}.")
        unless template-infos(repo => %proj<path>, :$!home).first(*<name> eq $name);
    $!lock.protect: {
        with set-pipeline-account(%proj<path>.Str, $name, $id, :$!home) { return error(500, $_) }
        json(200, { pipeline => $name, account => $id // Any })
    }
}

#| The framework of a new run (E11, E4): the body's `framework`, else the
#| project's default (E13). An error response (it has `bytes`) when it is
#| unknown, `legacy`, or has a problem (api.md §12.4).
method !body-framework(%proj, $body --> Hash) {
    my $name = $body<framework> // project-framework(%proj<path>.Str, :$!home);
    return error(400, 'framework must be the name of a framework, like {"framework": "full"}.')
        unless $name ~~ Str && $name.chars;
    with framework-refusal($name, home => self!home) { return error(400, $_) }
    find-framework($name, home => self!home)
}

#| E15: the templates the project can start, and the agents an `agent`
#| parameter can name. `task` is the first `text` parameter without a
#| default, `context` the `text` parameter of that name. With
#| `?framework=NAME` only the templates that framework offers, without it
#| those of the project's default framework (§9.2, §12.2).
method !templates(%proj, Str $query = '' --> Hash) {
    my $name = query-param($query, 'framework') // project-framework(%proj<path>.Str, :$!home);
    my %fw = find-framework($name, home => self!home)
        // return error(400, "There is no framework \"$name\".");
    return error(400, "Framework $name cannot be used: %fw<problem>") without %fw<templates>;
    # `tree`: where a run of it works (api.md §11.1), by the runner's rule.
    my %shape;
    %shape{.pipeline.name} //= .pipeline.data for templates(repo => %proj<path>, :$!home);
    my %saved = pipeline-accounts(%proj<path>.Str, :$!home);
    # api.md §48.6: each pipeline's priority and to-dos; a broken file shows none, and why.
    my %pipes = read-pipelines(home => self!home);
    my @templates = template-infos(repo => %proj<path>, :$!home)
                    .grep({ offers-template(%fw, .<name>) }).map(-> %t {
        my @params = %t<parameters>.list;
        %( name => %t<name>, source => %t<source>, purpose => %t<purpose>,
           tree => wants-worktree(%shape{%t<name>} // {}) ?? 'worktree' !! 'main',
           parameters => @params.Array, optional => %t<optional>.Array,
           task => (@params.first({ .<kind> eq 'text' && !.<default>.defined }) // {})<name> // Any,
           context => (@params.first({ .<kind> eq 'text' && .<name> eq 'context' }) ?? 'context' !! Any),
           problem => %t<problem> // Any,
           # api.md §45.7: the pipeline's saved account, null when none.
           account => %saved{%t<name>} // Any,
           |pipeline-entry(%pipes, %proj<id>, %t<name>) )
    });
    json(200, { templates => @templates.Array, agents => agent-names(repo => %proj<path>, :$!home).Array,
                archived => archived-templates(repo => %proj<path>).Array, pipelines_problem => %pipes<problem> // Any })
}

# --- Building a pipeline (E26 to E28, api.md §13) ------------------------------------

#| E27: one template as the builder shows it, or Nil when the lookup has
#| no template `name`. `version` is the sha256 of the file's bytes. A
#| file in .tako/ that does not parse is listed with its problem (§16.1)
#| and shown with graph null; `at` is the file E30 just wrote, for when
#| the lookup no longer finds the name in it.
method !template-view(%proj, Str $name, Str :$at --> Hash) {
    return Nil unless is-name($name);
    my $repo = %proj<path>;
    my $file = $at // ".tako/$name.tako";
    my %info = template-infos(:$repo, :$!home).first(*<name> eq $name)
        // ($repo.add($file).f ?? %( :$file, source => 'repository' ) !! return Nil);
    my $path = %info<file>.IO.is-absolute ?? %info<file>.IO !! $repo.add(%info<file>);
    my $bytes = (try $path.slurp(:bin)) // return Nil;
    my $text = (try $bytes.decode('utf8')) // '';
    my $known := known-contracts(:$repo, :$!home, projects => self!handles);
    my @library = templates(:$repo, :$!home)».pipeline;
    my $parsed = parse-text($text, file => %info<file>, :$known, :@library);
    my $parses = so Tako::Grammar.parse($text.subst("\r\n", "\n", :g));
    my $graph = $parses ?? $parsed.pipeline($name) !! Nil;
    %( :$name, file => %info<file>, source => %info<source>, :$path, :$parses,
       editable => %info<source> eq 'repository' && $path.basename ne 'agents.tako',
       version => 'sha256:' ~ sha256-hex($bytes), :$text, graph => ($graph ?? $graph.data !! Any),
       problems => check-text($text, file => %info<file>, :$repo, :$!home, handles => self!handles)».data.Array )
}

sub view-json(%v --> Hash) { %v{<name file source editable version text graph problems>}:p.Hash }

#| E27.
method !template(%proj, Str $name --> Hash) {
    my %v = self!template-view(%proj, $name) // return error(404, "There is no template \"$name\".");
    json(200, view-json(%v))
}

#| Writes `text` to `.tako/tmp/<name>.tako`, then renames it onto `path`
#| unless `path` changed since it held `version` (re-hashed just before
#| the rename), or, without `version`, unless `path` appeared meanwhile.
#| False when it changed. The tmp file never stays, a failure included.
sub write-template(IO::Path $repo, Str $name, IO::Path $path, Str $text, Str $version? --> Bool) is export {
    my $tmp-dir = $repo.add('.tako/tmp');
    my $tmp = $tmp-dir.add("$name.tako");
    LEAVE { try $tmp.unlink if $tmp.e; try $tmp-dir.rmdir }    # rmdir only when empty
    $tmp-dir.mkdir;
    $tmp.spurt($text);
    return False if $version.defined
        ?? 'sha256:' ~ sha256-hex((try $path.slurp(:bin)) // Blob.new) ne $version
        !! $path.e;
    $tmp.rename($path);
    True
}

#| E26: a new template in `.tako/<name>.tako`, empty or a copy of `from`.
method !new-template(%proj, %req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    my ($name, $purpose, $from) = $body<name purpose from>;
    return error(400, 'name must be a text, like {"name": "review-fix"}.') unless $name ~~ Str;
    return error(400, "\"$name\" is not a name — use lower-case letters, digits and single hyphens.")
        unless is-name($name);
    return error(400, '"agents" is the contracts file (.tako/agents.tako); pick another name.') if $name eq 'agents';
    return error(400, 'purpose must be one line of text.')
        if $purpose.defined && !($purpose ~~ Str && $purpose !~~ / \v /);
    return error(400, 'from must be the name of a template.') if $from.defined && !($from ~~ Str && is-name($from));
    my $repo = %proj<path>;
    $!lock.protect: {
        my @infos = template-infos(:$repo, :$!home);
        my $text;
        with $from {
            my %f = @infos.first(*<name> eq $from) // return error(404, "There is no template \"$from\".");
            my $file = %f<file>.IO.is-absolute ?? %f<file>.IO !! $repo.add(%f<file>);
            $text = copied-template-text((try $file.slurp) // '', $from, $name)
                // return error(409, "The template \"$from\" does not parse — fix the text first.");
        }
        else { $text = new-template-text($name, $purpose) }
        with @infos.first(*<name> eq $name) -> %taken {
            return error(409, "There is already a template \"$name\" (%taken<source>). Pick another name, "
                              ~ "or copy it with from: \"$name\".")
                unless ($from // '') eq $name && %taken<source> ne 'repository';
        }
        my $path = $repo.add(".tako/$name.tako");
        return error(409, "There is already a file .tako/$name.tako. Pick another name.") if $path.e;
        $repo.add('.tako').mkdir;
        write-template($repo, $name, $path, $text)
            || return error(409, "There is already a file .tako/$name.tako. Pick another name.");
        json(200, view-json(self!template-view(%proj, $name)))
    }
}

#| E28: apply graph edits all or none to the text whose `version` the UI
#| last saw; under the lock, re-hashed just before the rename (§13.2).
method !edit-template(%proj, Str $name, %req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    return error(400, 'version must be the version E27 gave, like "sha256:4b1e…".')
        unless $body<version> ~~ Str && $body<version>.starts-with('sha256:');
    return error(400, 'ops must be a list of graph edits.') unless $body<ops> ~~ Positional;
    $!lock.protect: {
        my %v = self!template-view(%proj, $name) // return error(404, "There is no template \"$name\".");
        return copy-first(%v) unless %v<source> eq 'repository';
        return json(409, %( error => 'The file changed on disk; your edit was not applied. The canvas now shows the file.',
                            |view-json(%v) )) if %v<version> ne $body<version>;
        return error(409, "The file {%v<file>} does not parse — fix it in Text first.") unless %v<parses>;
        return json(200, view-json(%v)) unless $body<ops>.elems;
        my %r = apply-ops(%v<text>, $name, $body<ops>.list);
        return json(400, %( error => %r<error>, op => %r<op> )) with %r<error>;
        # Nothing changed (connect: already there): not written, a CRLF file keeps its CRLF.
        return json(200, view-json(%v)) if %r<text> eq %v<text>.subst("\r\n", "\n", :g);
        unless write-template(%proj<path>, $name, %v<path>, %r<text>, %v<version>) {
            return json(409, %( error => 'The file changed on disk; your edit was not applied. The canvas now shows the file.',
                                |view-json(self!template-view(%proj, $name)) ));
        }
        json(200, view-json(self!template-view(%proj, $name)))
    }
}

sub text-stale(%now --> Hash) {
    json(409, %( error => 'The file changed on disk; your text was not saved. It is still in the box.', |view-json(%now) ))
}

sub copy-first(%v --> Hash) {
    error(409, "The template \"%v<name>\" is {%v<source> eq 'home' ?? 'in ~/.tako' !! 'shipped with Tako'}"
               ~ " and is not edited here — copy it first (from: \"%v<name>\").")
}

#| E30 (api.md §16.1): replace the whole file with `text` when the file is
#| still `version`. Text that does not parse is saved (16.9 #1); text
#| that parses must still declare `pipeline NAME`. `\r\n` becomes `\n`,
#| nothing else is changed. Under the lock, re-hashed before the rename.
method !save-text(%proj, Str $name, %req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    return error(400, 'version must be the version E27 gave, like "sha256:4b1e…".')
        unless $body<version> ~~ Str && $body<version>.starts-with('sha256:');
    return error(400, 'text must be the whole file as a text, like {"version": "sha256:…", "text": "pipeline …"}.')
        unless $body<text> ~~ Str;
    my $text = $body<text>.subst("\r\n", "\n", :g);
    $!lock.protect: {
        my %v = self!template-view(%proj, $name) // return error(404, "There is no template \"$name\".");
        return copy-first(%v) unless %v<source> eq 'repository';
        return text-stale(%v) if %v<version> ne $body<version>;
        return error(409, "The file {%v<file>} is the contracts file and is not edited here.") unless %v<editable>;
        with Tako::Grammar.parse($text) -> $m {
            return error(400, "The text no longer declares pipeline \"$name\" — the template is named after it. "
                              ~ "Keep \"pipeline {$name}(\", or make a new template.")
                unless $m<declaration>.first({ .Str.starts-with('pipeline') && ~.<name> eq $name });
        }
        # The same text: not written, a CRLF file keeps its CRLF.
        return json(200, view-json(%v)) if $text eq %v<text>.subst("\r\n", "\n", :g);
        write-template(%proj<path>, $name, %v<path>, $text, %v<version>)
            || return text-stale(self!template-view(%proj, $name, at => %v<file>));
        json(200, view-json(self!template-view(%proj, $name, at => %v<file>)))
    }
}

# --- Runs ----------------------------------------------------------------------------

#| E1; `?archived=1` lists the runs in History instead (api.md §17.3).
method !list(%proj, Str $query = '' --> Hash) {
    my %l = run-listing(repo => %proj<path>, :$!home, archived => (query-param($query, 'archived') // '') eq '1',
                        handles => self!handles);
    json(200, { runs => %l<runs>.map({ self!ticket-row($_) }).Array, archived => %l<archived> })
}

# --- The ticket: Linear and Jira (E39 to E41, E44, E45, api.md §26, §28) ---------------

#| An E1 or E33 row with its ticket's title and state from its tracker's
#| memo (a ticket without `tracker` is Linear's, api.md §28.1).
method !ticket-row(%row --> Hash) {
    my $t = %row<ticket>;
    return %row unless $t ~~ Associative;
    %( |%row, ticket => ($t<tracker> // 'linear') eq 'jira' ?? $!jira.overlay($t) !! $!linear.overlay($t) )
}

#| Which tracker a pasted ref names (api.md §28.2): `{tracker, id, url, site?}` or `{error}`.
method !resolve(Str $ref --> Hash) {
    resolve-ref($ref, linear => $!linear.has-key, sites => $!jira.saved)
}

#| The ticket a run freezes from a ref (E11, E4, E41): `{tracker, …}` from
#| the parse plus the tracker's memo, never a call; or a 400 response.
method !frozen-ticket($ref --> Hash) {
    return error(400, $NOT-ANY-TICKET) unless $ref ~~ Str;
    my %p = self!resolve($ref);
    return error(400, %p<error>) if %p<error>;
    %p<tracker> eq 'jira' ?? $!jira.frozen(%p) !! %( tracker => 'linear', |$!linear.frozen(%p) )
}

#| The ticket of a start body (E11, E4): Nil when none is given, the frozen
#| ticket, or a 400 response.
method !body-ticket($body) {
    return Nil unless $body<ticket>.defined;
    self!frozen-ticket($body<ticket>)
}

#| E44: which trackers and Jira sites are set up; with `ref`, that ticket
#| from its tracker's memo or one call with that site's credentials.
method !ticket(Str $query --> Hash) {
    my $ref = query-param($query, 'ref');
    return json(200, { linear => { key => $!linear.has-key }, jira => $!jira.sites.Array }) without $ref;
    my %p = self!resolve($ref);
    return error(400, %p<error>) if %p<error>;
    return json(200, $!jira.lookup(%p)) if %p<tracker> eq 'jira';
    my %r = $!linear.lookup(%p);
    json(200, { tracker => 'linear', credentials => %r<key>, ticket => { tracker => 'linear', |%r<ticket> },
                checked => %r<checked>, error => %r<error> })
}

#| E45: save one Jira site's email and token once `/myself` accepts them,
#| or remove that site (`token: null`).
method !jira-key(%req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    return error(400, 'site must be a Jira Cloud site, token a Jira API token or null to remove it.')
        unless $body<site> ~~ Str && ($body<token>:exists) && (!$body<token>.defined || $body<token> ~~ Str)
            && (!$body<token>.defined || $body<email> ~~ Str);
    without $body<token> {
        my %r = $!jira.remove-site($body<site>);
        return error(%r<status>, %r<error>) if %r<status>;
        return json(200, { credentials => False, site => %r<site> });
    }
    my %r = $!jira.set-site($body<site>, $body<email>.trim, $body<token>.trim);
    return error(%r<status>, %r<error>) if %r<status>;
    json(200, { credentials => True, site => %r<site>, name => %r<name> })
}

#| E39: whether a key is saved; with `ticket`, that ticket from the memo
#| or one call to Linear.
method !linear(Str $query --> Hash) {
    my $ref = query-param($query, 'ticket');
    return json(200, { key => $!linear.has-key }) without $ref;
    my %p = parse-ticket($ref) // return error(400, $NOT-A-TICKET);
    json(200, $!linear.lookup(%p))
}

#| E40: save the key once Linear accepts it, or remove it (`null`).
method !linear-key(%req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    return error(400, 'key must be a Linear API key, or null to remove it.')
        unless ($body<key>:exists) && (!$body<key>.defined || $body<key> ~~ Str);
    without $body<key> {
        $!linear.remove-key;
        return json(200, { key => False });
    }
    my %r = $!linear.set-key($body<key>.trim);
    return error(%r<status>, %r<error>) if %r<status>;
    json(200, { key => True, name => %r<name> })
}

#| E41: `run-ticket` on a started run, written through its runner, as E31.
method !run-ticket(%proj, Str $id, %req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    return error(400, 'ticket must be a Linear or Jira URL or id, or null to unpin it.')
        unless ($body<ticket>:exists) && (!$body<ticket>.defined || $body<ticket> ~~ Str);
    my $ticket = Any;
    with $body<ticket> {
        $ticket = self!frozen-ticket($_);
        return $ticket if $ticket<bytes>:exists;
    }
    $!lock.protect: {
        my %run = self!load(%proj, $id) // return no-run($id);
        return error(409, "Run $id has not started. Pick the ticket in the Start panel.")
            if %run<state><run> eq 'ready';
        my %e = self!with-runner(%proj, %run, *.ticket($ticket));
        CATCH { when X::Tako::Conflict { return error(409, .message) } }
        json(200, { seq => %e<seq> })
    }
}

# --- Names (E42, E43, api.md §27) -----------------------------------------------------

#| E42's rule for a run's name (api.md §27.2): trimmed; empty means the
#| default (Nil); else 1 to 80 graphemes, one line, no control character.
#| Returns `(ok, name)`; not ok is a 400.
sub run-name($given --> List) {
    return (True, Nil) without $given;
    my $name = $given.trim;
    return (True, Nil) unless $name.chars;
    return (False, Nil) if $name.chars > 80 || $name ~~ / <:Cc> | \v /;
    (True, $name)
}

#| E42: `run-renamed` on any run, written through its runner, as E31 and
#| E41. The same name as now writes nothing (`seq` null).
method !rename-run(%proj, Str $id, %req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    return error(400, 'name must be a text, or null to go back to the default, like {"name": "Discount field"}.')
        unless ($body<name>:exists) && (!$body<name>.defined || $body<name> ~~ Str);
    my ($ok, $name) = run-name($body<name>);
    return error(400, "A run's name is one line of at most 80 characters.") unless $ok;
    $!lock.protect: {
        my %run = self!load(%proj, $id) // return no-run($id);
        return json(200, { seq => Any }) if (%run<state><name> // '') eq ($name // '');
        my %e = self!with-runner(%proj, %run, *.rename($name));
        CATCH {
            when X::Tako::Conflict {
                return error(409, "Run $id is conducted by another Tako process. Rename it there, or when it has ended.")
            }
        }
        json(200, { seq => %e<seq> })
    }
}

# --- Own statuses (E71 to E73, api.md §42) ----------------------------------------------

#| E71: `run-status` on any run, written through its runner as E42. The
#| label and `end` come from the project's list in force now (§42.1); the
#| same status and note as the fold write nothing (`seq` null).
method !run-status(%proj, Str $id, %req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    return error(400, 'status must be a status id, or null for no status, like {"status": "in-review", "note": "PR #42"}.')
        unless ($body<status>:exists) && (!$body<status>.defined || $body<status> ~~ Str);
    my $status = $body<status>;
    my ($ok, $note) = status-note($body<note>);
    return error(400, "A note is one line of at most {MAX-NOTE} characters.") unless $ok;
    $note = Nil without $status;
    $!lock.protect: {
        my %run = self!load(%proj, $id) // return no-run($id);
        my ($label, $end);
        with $status {
            my @list = list-in-force(read-statuses(home => self!home), %proj<id>);
            my $k = @list.first(*<id> eq $status, :k)
                // return error(400, "There is no status \"$status\" in {%proj<name>}'s list. Open the list again.");
            ($label, $end) = @list[$k]<label>, $k == @list.end;
        }
        my $now = %run<state><status>;
        return json(200, { seq => Any })
            if ($now ?? $now<id> !! Str) eqv ($status // Str) && (!$status.defined || ($now<note> // Str) eqv ($note // Str));
        my %e = self!with-runner(%proj, %run, *.status($status, :$label, :$end, :$note));
        CATCH {
            when X::Tako::Conflict {
                return error(409, "Run $id is conducted by another Tako process. Set its status there, or when it has ended.")
            }
        }
        json(200, { seq => %e<seq> })
    }
}

#| E72: the default list and every project's own list (§42.5).
method !statuses(--> Hash) { json(200, read-statuses(home => self!home)) }

#| E73: replaces one whole list, or removes it (`statuses: null`), under
#| the server lock; answers as E72. A file that does not parse is 409 and
#| stays as it is.
method !set-statuses(%req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    my $scope = $body<scope>;
    return error(400, 'scope must be default or project.') unless $scope ~~ Str && $scope eq any <default project>;
    my $project = $body<project>;
    if $scope eq 'project' {
        return error(400, 'project is required for a project list: the id E13 gives.')
            unless $project ~~ Str && $project.chars;
        self!project($project) // return error(404, "There is no project $project.");
    }
    return error(400, 'statuses is required: the whole list, or null to remove it.') unless $body<statuses>:exists;
    my $list = $body<statuses>;
    if $list.defined {
        with list-problem($list, :new) { return error(400, $_) }
    }
    $!lock.protect: {
        my $home = self!home;
        with statuses-file-broken(:$home) { return error(409, $_) }
        write-statuses(:$home, :$scope, project => ($scope eq 'project' ?? $project !! Str), :$list);
        json(200, read-statuses(:$home))
    }
}

# --- Priority and to-dos (E86 to E89, api.md §48) ---------------------------------------

#| E86: `run-priority` on any run, written through its runner as E71. The
#| same level as the fold writes nothing (`seq` null).
method !run-priority(%proj, Str $id, %req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    my ($ok, $priority) = body-priority($body);
    return error(400, PRIORITY-RULE) unless $ok;
    $!lock.protect: {
        my %run = self!load(%proj, $id) // return no-run($id);
        return json(200, { seq => Any }) if ((%run<state><priority> // {})<level> // Str) eqv ($priority // Str);
        my %e = self!with-runner(%proj, %run, *.priority($priority));
        CATCH {
            when X::Tako::Conflict {
                return error(409, "Run $id is conducted by another Tako process. Change it there, or when it has ended.")
            }
        }
        json(200, { seq => %e<seq> })
    }
}

#| E87: one `run-todo`, checked against the folded list (Tako::Pipelines
#| `todo-change`) under the server lock, so two tabs' ops both land in turn.
method !run-todo(%proj, Str $id, %req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    $!lock.protect: {
        my %run = self!load(%proj, $id) // return no-run($id);
        my %s = %run<state>;
        my %c = todo-change($body, (%s<todos> // []).list, used => (%s<todo-ids> // set()).keys.map({ $_ => True }).Hash);
        return error(%c<status>, %c<error>) if %c<status>;
        return json(200, { seq => Any, todo => %c<todo> }) if %c<unchanged>;
        my %e = self!with-runner(%proj, %run, *.todo(%c<event>));
        CATCH {
            when X::Tako::Conflict {
                return error(409, "Run $id is conducted by another Tako process. Change it there, or when it has ended.")
            }
        }
        json(200, { seq => %e<seq>, todo => %c<todo> })
    }
}

#| E88 (`what` priority) and E89 (`what` todos): pipeline `name`'s entry in
#| ~/.tako/pipelines.json changed by one op on the current file, under the
#| server lock; answers the whole entry. A file that cannot be read is 409
#| and is never written. NAME is any pipeline E15 lists (as E84).
method !pipeline-change(%proj, Str $name, Str $what, %req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    my ($ok, $priority) = body-priority($body);
    return error(400, PRIORITY-RULE) if $what eq 'priority' && !$ok;
    return error(404, "There is no pipeline \"$name\" in {%proj<name>}.")
        unless template-infos(repo => %proj<path>, :$!home).first(*<name> eq $name);
    my $home = self!home;
    $!lock.protect: {
        my %r = read-pipelines(:$home);
        return error(409, %r<problem>) with %r<problem>;
        my %entry = pipeline-entry(%r, %proj<id>, $name);
        my %out = pipeline => $name;
        if $what eq 'priority' {
            unless (%entry<priority> // Str) eqv ($priority // Str) {
                %entry<priority> = $priority;
                write-pipeline-entry(%proj<id>, $name, %entry, :$home);
            }
        }
        else {
            my @todos = %entry<todos>.list.map(*.Hash);
            my %c = todo-change($body, @todos);
            return error(%c<status>, %c<error>) if %c<status>;
            %out<todo> = %c<todo>;
            with %c<event> -> %e {
                todo-op(@todos, my %ids, %e);
                %entry<todos> = @todos.Array;
                write-pipeline-entry(%proj<id>, $name, %entry, :$home);
            }
        }
        CATCH { default { return error(500, "Cannot write {pipelines-file(:$home).absolute}: {.message}") } }
        json(200, %( |%out, |pipeline-entry(read-pipelines(:$home), %proj<id>, $name) ))
    }
}

#| The `.tako/` templates and `ready` runs of the project that name
#| pipeline `name` (E43 `still_named`, api.md §27.4): a `use` in another
#| template, a ready run's `start`.
method !still-named(%proj, Str $name --> Hash) {
    my $repo = %proj<path>;
    my $repo-dir = $repo.add('.tako').absolute ~ $*SPEC.dir-sep;
    my @templates = templates(:$repo, :$!home).grep({
        my $path = .file.IO.is-absolute ?? .file.IO !! $repo.add(.file);
        $path.absolute.starts-with($repo-dir) && .pipeline.name ne $name && uses-pipeline(.pipeline.blocks, $name)
    }).map(*.pipeline.name).unique.sort;
    my @runs = run-ids($repo).grep(-> $id {
        my $dir = runs-dir($repo).add($id);
        !read-events($dir.add('events.jsonl')).first(&moves-run)
            && (named-pipeline((try $dir.add('run.tako').slurp) // '') // '') eq $name
    }).sort;
    %( runs => @runs.Array, templates => @templates.Array )
}

#| Whether a block list has `use …: NAME` at any depth.
sub uses-pipeline(@blocks, Str $name --> Bool) {
    so @blocks.first({
        $_ ~~ Tako::Graph::Use ?? .pipeline eq $name
            !! $_ ~~ Tako::Graph::Loop | Tako::Graph::Parallel && uses-pipeline(.children, $name)
    })
}

#| The pipeline a run's `start` names, read from the text (a ready run).
sub named-pipeline(Str $source) {
    $source ~~ /^^ \h* 'start' \h+ (<-[\s{]>+)/ && is-name(~$0) ?? ~$0 !! Nil
}

#| E43 (api.md §27.4): renames a pipeline of this project's `.tako/`: its
#| `pipeline` line and the purpose's leading `OLD:`, then its file, all
#| under the lock. References stay as they are (27.6 #2) and are listed in
#| `still_named`. The new file is written to .tako/tmp and renamed into
#| place, never over an existing file; the old file is removed after.
method !rename-template(%proj, Str $name, %req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    return error(404, "There is no template \"$name\".") unless is-name($name);
    return error(400, 'version must be the version E27 gave, like "sha256:4b1e…".')
        unless $body<version> ~~ Str && $body<version>.starts-with('sha256:');
    my $new = $body<name>;
    return error(400, 'name must be a text, like {"version": "sha256:…", "name": "build-and-check"}.') unless $new ~~ Str;
    return error(400, "\"$new\" is not a name — use lower-case letters, digits and single hyphens.") unless is-name($new);
    return error(400, '"agents" is the contracts file (.tako/agents.tako); pick another name.') if $new eq 'agents';
    my $repo = %proj<path>;
    $!lock.protect: {
        # Step 1: a template of this project's .tako/, not the contracts file, that parses.
        my @infos = template-infos(:$repo, :$!home);
        my %t = @infos.first(*<name> eq $name) // return error(404, "There is no template \"$name\".");
        return error(409, "The template \"$name\" is {%t<source> eq 'home' ?? 'in ~/.tako' !! 'shipped with Tako'}. "
                          ~ "Copy it under the new name: New pipeline from it.") unless %t<source> eq 'repository';
        my $path = $repo.add(%t<file>);
        return error(409, "The file %t<file> is the contracts file; its pipelines are not renamed here.")
            if $path.basename eq 'agents.tako';
        return error(409, "The file %t<file> does not parse — fix the text first.") if %t<problem>.defined;
        # api.md §45.7: the saved account must go with the name; a broken
        # projects.json refuses the rename rather than dropping it.
        with projects-problem(:$!home) { return error(409, $_) }
        # api.md §48.5: the priority and to-dos go with the name; a broken
        # pipelines.json refuses the rename rather than leave them behind.
        with read-pipelines(home => self!home)<problem> { return error(409, $_) }
        # Step 2: the new name, free in every source.
        my %v = self!template-view(%proj, $name) // return error(404, "There is no template \"$name\".");
        return json(200, %( |view-json(%v), still_named => self!still-named(%proj, $name) )) if $new eq $name;
        with @infos.first(*<name> eq $new) -> %taken {
            return error(409, "There is already a template \"$new\" (%taken<source>). Pick another name.");
        }
        # api.md §48.5: an archived (or removed) pipeline's entry is kept under
        # its name; the move would overwrite it, or hand it to this pipeline.
        with read-pipelines(home => self!home)<projects>{%proj<id>}{$new} {
            return error(409, "\"$new\" still has priority or to-dos from an archived pipeline; Tako cannot clear them "
                ~ "while it is archived. Pick another name, or restore \"$new\", clear them and archive it again "
                ~ "(or delete its entry in {pipelines-file(home => self!home).absolute}).");
        }
        # Step 3: the file as the UI saw it.
        return json(409, %( error => 'The file changed on disk; nothing was renamed.', |view-json(%v) ))
            if %v<version> ne $body<version>;
        # Step 4: the declaration's name and the purpose's `OLD:`; every other byte stays.
        my $text = renamed-template-text(%v<text>, $name, $new)
            // return error(409, "The file %t<file> does not parse — fix the text first.");
        # Step 5: never over another file (rename(2) would replace it silently).
        my $own-file = $path.basename eq "$name.tako";
        my $target = $own-file ?? $repo.add(".tako/$new.tako") !! $path;
        return error(409, "There is already a file .tako/$new.tako. Pick another name, or move that file first.")
            if $own-file && ($target.e || $target.l);
        # Step 6: tmp, re-hash, rename into place, then remove the old file.
        unless write-renamed($repo, $new, $path, $target, $text, %v<version>) {
            my %now = self!template-view(%proj, $name) // %v;
            return json(409, %( error => 'The file changed on disk; nothing was renamed.', |view-json(%now) ));
        }
        my $at = $own-file ?? ".tako/$new.tako" !! %t<file>;
        # api.md §45.7: the pipeline's saved account goes to the new name and
        # stays under the old one, for ready runs that still name it.
        with set-pipeline-account($repo.Str, $name, Nil, :$!home, copy-to => $new) { note "Tako: $_" }
        # api.md §48.5: moved, not copied: a later pipeline of the old name starts with none.
        try { move-pipeline-entry(%proj<id>, $name, $new, home => self!home); CATCH { default { note "Tako: {.message}" } } }
        my %after = self!template-view(%proj, $new, :$at) // return error(500, "The template \"$new\" was written to $at but cannot be read back.");
        json(200, %( |view-json(%after), still_named => self!still-named(%proj, $name) ))
    }
}

#| E43 step 6: `text` to `.tako/tmp/<new>.tako`; `from` hashed again (False
#| when it is no longer `version`); then the tmp file renamed to `to`, which
#| must not exist unless it is `from` itself, then `from` removed. A crash
#| in between leaves both files, each a valid template. The tmp file never
#| stays.
sub write-renamed(IO::Path $repo, Str $new, IO::Path $from, IO::Path $to, Str $text, Str $version --> Bool) is export {
    my $tmp-dir = $repo.add('.tako/tmp');
    my $tmp = $tmp-dir.add("$new.tako");
    LEAVE { try $tmp.unlink if $tmp.e; try $tmp-dir.rmdir }    # rmdir only when empty
    $tmp-dir.mkdir;
    $tmp.spurt($text);
    return False if 'sha256:' ~ sha256-hex((try $from.slurp(:bin)) // Blob.new) ne $version;
    my $same = $from.absolute eq $to.absolute;
    return False if !$same && ($to.e || $to.l);
    $tmp.rename($to, createonly => !$same);
    $from.unlink unless $same;
    True
}

method !show(%proj, Str $id --> Hash) {
    my %run = self!load(%proj, $id) // return no-run($id);
    json(200, %( id => $id, state => %run<state><run>, source => %run<source>,
                 pipeline => run-summary(%run)<pipeline>,
                 graph => %run<graph> // Any, start => (%run<start> ?? %run<start>.data !! Any),
                 problems => %run<problems>.Array, events => %run<events>.Array,
                 worktree => %run<state><worktree> // Any, worktrees => (%run<state><worktrees> // []).Array,
                 archived => %run<state><archived> // Any,
                 # api.md §42.6: "Can resume until", null without an open status.
                 resume => run-resume(%run<state>, resume-target(%run<state>, %run<events>.list),
                                      repo => %proj<path>.IO, home => self!home) // Any ))
}

sub no-run(Str $id --> Hash) { error(404, "There is no run $id.") }

#| Where an SSE stream begins: Last-Event-ID, else `after`, else 0; Nil
#| when that is not a whole number.
sub sse-after(%headers, Str $query) {
    my $after = %headers<last-event-id> // query-param($query, 'after') // '0';
    $after ~~ /^ \d+ $/ ?? +$after !! Nil
}

#| E3: the stream itself is set up by the connection; this decides where
#| it begins, or answers 204 / 404.
method !events(%proj, Str $id, %headers, Str $query --> Hash) {
    my %run = self!load(%proj, $id) // return no-run($id);
    my $after = sse-after(%headers, $query)
        // return error(400, 'Last-Event-ID and after must be whole numbers.');
    my $last = %run<events> ?? %run<events>.tail<seq> !! 0;
    # A worktree step still to come (its end after Stop, a merge's clean-up) keeps it open.
    my $pending = so (%run<state><worktrees> // []).first({
        .<state> eq 'open' || (.<state> eq any(<merged discarded>) && !.<removed> && !.<failed>)
    });
    return response(204, '', '') if run-over(%run<events>) && !$pending && $last <= $after;
    { sse => { watch => %run<dir>, pull => events-pull(%run<dir>.add('events.jsonl'), $after) } }
}

#| E12: live text of one stage execution, from its stream file (api.md
#| §9.4). 404 unless the block is a stage with a `block-started` for that
#| execution; 204 when it no longer runs and nothing new is left.
method !live(%proj, Str $id, Str $block, Str $exec, %headers, Str $query --> Hash) {
    my %run = self!load(%proj, $id) // return no-run($id);
    my $after = sse-after(%headers, $query)
        // return error(400, 'Last-Event-ID and after must be whole numbers.');
    return error(404, "Block $block has no execution $exec.") unless $exec ~~ /^ \d+ $/;
    my $node = find-block((%run<graph> // {})<blocks> // [], $block);
    return error(404, "Block $block is not a stage; only stages have live text.")
        unless $node && $node<kind> eq 'stage';
    return error(404, "Block $block has no execution $exec.")
        unless %run<events>.first({ .<type> eq 'block-started' && (.<block> // '') eq $block
                                    && (.<exec> // 0) == +$exec });
    my $only = query-param($query, 'only');
    return error(400, 'only must be "subagents".') if $only.defined && $only ne 'subagents';
    my $file = %run<dir>.add("blocks/{$block.subst('/', '--', :g)}.{+$exec}.stream.jsonl");
    my &pull = live-pull($file, %run<dir>.add('events.jsonl'), $block, +$exec, $after, subagents => $only.defined);
    if live-ended(%run<events>, $block, +$exec) {
        my ($texts) = pull();
        return response(204, '', '') unless @$texts;
        # Send what is left, then end.
        my $sent = False;
        return { sse => { watch => %run<dir>.add('blocks'),
                          pull => sub () { my $t = $sent ?? () !! $texts; $sent = True; ($t, True) } } };
    }
    { sse => { watch => %run<dir>.add('blocks'), :&pull } }
}

#| The block with id `id` anywhere in the graph's blocks, or Nil.
sub find-block(@blocks, Str $id) {
    for @blocks -> $b {
        return $b if ($b<id> // '') eq $id;
        with find-block($b<children> // [], $id) { return $_ }
    }
    Nil
}

#| E9, E10: blocks/<id>.<exec>.output.md | .diff, as the runner names
#| them (a `/` in an id becomes `--`). E10 with `?turn=N`: a chat turn's
#| diff, blocks/<id>.<exec>.turn-N.diff (api.md §10.4).
method !block-file(%proj, Str $id, Str $block, Str $exec, Str $kind, Str $query = '' --> Hash) {
    my %run = self!load(%proj, $id) // return no-run($id);
    my $turn = $kind eq 'diff' ?? query-param($query, 'turn') !! Nil;
    # api.md §19.6: `project`, a handle of run-started.projects: that tree's diff.
    my $project = $kind eq 'diff' ?? query-param($query, 'project') !! Nil;
    my $missing = error(404, "Block $block has no $kind for execution $exec"
                             ~ ($turn.defined ?? ", turn $turn" !! '')
                             ~ ($project.defined ?? " in $project." !! '.'));
    return $missing unless $block ~~ /^ <[a..z0..9:/-]>+ $/ && $exec ~~ /^ \d+ $/;
    return $missing if $turn.defined && $turn !~~ /^ \d+ $/;
    return $missing if $project.defined && $project ∉ (%run<state><projects> // {}).keys;
    my $diff = ($turn.defined ?? "turn-{+$turn}." !! '') ~ ($project.defined ?? "$project." !! '') ~ 'diff';
    my $file = %run<dir>.add("blocks/{$block.subst('/', '--', :g)}.{+$exec}."
                             ~ ($kind eq 'output' ?? 'output.md' !! $diff));
    return $missing unless $file.f;
    with-headers(response(200, $file.slurp(:bin),
                          $kind eq 'output' ?? 'text/markdown; charset=utf-8' !! 'text/plain; charset=utf-8'), USER-BYTES)
}

#| The built frontend: a file of the web app's build, else its index.html.
method !static(Str $method, @raw --> Hash) {
    return error(405, 'Use GET.') unless $method eq 'GET';
    my $dist = $!dist.add('index.html').f || !$!dist.add('dist/index.html').f ?? $!dist !! $!dist.add('dist');
    my $index = $dist.add('index.html');
    return response(404, not-built($dist), 'text/plain; charset=utf-8') unless $index.f;
    my @parts = @raw.map(&uri-decode);
    my $file = $index;
    # A decoded part is one name: `%2F` would make `assets/../..` a way out of dist.
    if @parts && !@parts.first({ $_ eq '..' || .starts-with('.') || .contains(any('/', '\\', ':', "\0")) }) {
        my $candidate = $dist.add(@parts.join('/'));
        $file = $candidate if $candidate.f;
    }
    response(200, $file.slurp(:bin), %TYPES{$file.extension.lc} // 'application/octet-stream')
}

#| What to do when there is no built web app, with full paths.
sub not-built(IO::Path $dist --> Str) {
    my $web = $dist.parent;
    "The web app is not built: there is no {$dist.add('index.html').absolute}.\n"
    ~ ($web.add('package.json').f
        ?? "Build it:  cd {$web.absolute} && npm install && npm run build\n"
         ~ "Or start Tako with --web <dir> (or TAKO_WEB=<dir>) naming a built web/dist.\n"
        !! "Start Tako with --web <dir> (or TAKO_WEB=<dir>) naming a built web/dist. To build one "
         ~ "from a Tako checkout:  cd <checkout>/web && npm install && npm run build\n")
}

# --- Commands (E4 to E8, E11) -----------------------------------------------------------

my %DONE = start => 'started', answer => 'answered', pause => 'paused', resume => 'resumed',
           stop => 'stopped';

#| The JSON object a POST sends, or an error response (it has `bytes`).
sub json-body(%req --> Hash) {
    return error(400, 'A POST must send Content-Type: application/json.')
        unless (%req<headers><content-type> // '') ~~ /^ \s* 'application/json' \s* [ ';' | $ ] /;
    my $body = try from-json(%req<body>.decode('utf8'));
    return error(400, 'The body must be a JSON object, like {}.') unless $body ~~ Associative;
    # Callers tell an error from a body by `bytes`: a body with that key would
    # be sent back raw as the response, and the request hung.
    return error(400, 'No request takes a "bytes" field.') if $body<bytes>:exists;
    $body.Hash
}

method !command(%proj, Str $id, Str $command, %req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    $!lock.protect: {
        my %run = self!load(%proj, $id) // return no-run($id);
        return error(409, "Run $id was imported from a Claude Code session; it is a record "
                          ~ "and cannot be {%DONE{$command}}.") if %run<state><imported>;
        return in-history($id) if $command eq 'start' && by-hand(%run);
        given $command {
            when 'start'  { my $r = self!start-run(%proj, %run, $body);
                            $r ~~ Int ?? json(200, { seq => $r }) !! $r }
            when 'answer' { self!answer(%proj, %run, $body) }
            default       { self!control(%proj, %run, $command, $body) }
        }
    }
}

#| Why `parameters` or `skipped` of a body cannot be used, or Nil.
sub body-refusal($body) {
    my $given = $body<parameters> // {};
    my $skip  = $body<skipped>;
    return error(400, 'parameters must be an object of texts: {"name": "value"}.')
        unless $given ~~ Associative && $given.values.all ~~ Str && $given.keys.all.&is-name;
    return error(400, 'skipped must be a list of block names.')
        if $skip.defined && !($skip ~~ Positional && $skip.all ~~ Str);
    return error(400, 'conductor must be "tako" or "session".')
        if ($body<conductor>:exists) && !($body<conductor> ~~ Str && $body<conductor> eq any <tako session>);
    if $skip.defined && $skip.first({ !is-name($_) }) -> $bad {
        return error(400, "Run has problems: \"$bad\" cannot be skipped — skip may only name optional blocks.");
    }
    Nil
}

#| Another run whose block works in the project's main tree, as `{id,
#| project}` (`project` the E13 id of the project the run belongs to), or
#| Nil: one working turn per working tree (api.md §11.2, R2's reason across
#| runs). A run with a worktree works only there, so only the main tree is
#| ever shared. A chat of any project whose `run-started.projects` names
#| this one holds its main tree too (api.md §19.5). `except` is a run of
#| the project `home` (default: this one).
method !busy(%proj, Str $except?, :%home = %proj) {
    my &mine = -> %p, $id { $except.defined && $id eq $except && %p<id> eq %home<id> };
    # Only runs whose log is not over can hold it (the memo says which).
    for $!attention.live-ids(%proj<path>.IO) -> $id {
        next if mine(%proj, $id);
        my %run = self!load(%proj, $id) // next;
        next if %run<state><worktrees>;
        return %( :$id, project => %proj<id> ) if works(%run);
    }
    for $!attention.holders(%proj<id>) -> %h {
        my %p = project(%h<project>);
        next if %p<id> eq %proj<id> || mine(%p, %h<id>);
        my %run = self!load(%p, %h<id>) // next;
        next if %run<state><worktrees>;     # phase 2 (api.md §19.10): it works in worktrees only
        return %( id => %h<id>, project => %p<id> ) if works(%run);
    }
    Nil
}

#| A chat holds the working tree while a turn works or a tool request
#| waits; at "your turn" it holds nothing (api.md §10.3).
sub works(%run --> Bool) { so %run<state><run> eq 'running' || %run<state><chat-working> }

#| The other projects a run's chat holds (api.md §19.5), each as `project`
#| gives one, by handle.
sub held-projects(%run --> List) {
    (%run<state><projects> // {}).sort(*.key).map({
        my $path = .value.IO;
        %( id => project-id(.value), name => $path.basename, path => $path )
    }).List
}

#| A 409 when a chat's next turn may not work now: its home main tree or
#| one it holds is busy with another run (api.md §19.5). Else Nil.
method !trees-busy(%proj, %run) {
    with self!busy(%proj, %run<id>) { return busy-error(%proj, $_) }
    for held-projects(%run) -> %q {
        with self!busy(%q, %run<id>, home => %proj) { return busy-error(%q, $_) }
    }
    Nil
}

#| E11 `projects` (api.md §19.3): `{projects: {handle -> path}}`, or a 400. `name` is
#| the template, `main` whether it works in the main tree.
method !body-projects(%proj, $list, Str $name, Bool $main) {
    return { projects => {} } without $list;
    return error(400, 'projects must be a list of project ids, like ["-Users-you-dev-shop-web"].')
        unless $list ~~ Positional && $list.all ~~ Str;
    return { projects => {} } unless $list.elems;
    return error(400, "Only Just Claude can work in a second repository for now; template $name works in a worktree.")
        unless $main;
    my @all = list-projects(serve => $!repo, :$!home, :brief);
    my %handles = project-handles(@all);
    my %out;
    my %named;
    for $list.list -> $id {
        my $p = @all.first(*<id> eq $id)
            // return error(400, "\"$id\" is no project Tako knows — add it (New run → Add project…) first.");
        return error(400, "{$p<name>} is this run's own project; projects names only the other ones.")
            if $id eq %proj<id>;
        return error(400, "{$p<name>} is named twice in projects.") if %named{$id}++;
        my %h = %handles{$id};
        return error(400, "{$p<name>} has no handle Tako can use: %h<why>.") without %h<handle>;
        %out{%h<handle>} = $p<path>.Str;
    }
    { projects => %out }
}

#| The attachments of a body (api.md §10.2) as `{name, type, bytes}`, or an
#| error response (it has `bytes`).
sub body-attachments($list) {
    return [] without $list;
    return error(400, 'attachments must be a list of {"name", "type", "data"}.')
        unless $list ~~ Positional;
    return error(400, 'At most 10 attachments per message.') if $list.elems > 10;
    my @out;
    for $list.list -> $a {
        return error(400, 'Each attachment needs "name", "type" and "data" (base64) as texts.')
            unless $a ~~ Associative && ($a<name>, $a<type>, $a<data>).all ~~ Str && $a<name>.chars;
        return error(400, "Attachment {$a<name>}: \"{$a<type>}\" is not a media type.")
            unless $a<type> ~~ /^ <[\w.+-]>+ '/' <[\w.+-]>+ $/;
        my $bytes = decode-base64($a<data>);
        if $bytes ~~ Failure { $bytes.handled = True; return error(400, "Attachment {$a<name>}: data is not base64.") }
        with attachment-problem($a<name>, $a<type>, $bytes.elems) { return error(400, $_) }
        @out.push: %( name => $a<name>, type => $a<type>, :$bytes );
    }
    @out
}

#| Why an attachment is refused, or Nil: images up to 5 MB, anything else
#| up to 10 MB (api.md §10.2).
sub attachment-problem(Str $name, Str $type, Int $size --> Str) is export {
    my $image = $type eq any <image/png image/jpeg image/gif image/webp>;
    my $limit = $image ?? 5 !! 10;
    $size > $limit * 1024 * 1024
        ?? "Attachment $name is larger than $limit MiB{$image ?? ' (the limit for images)' !! ''}." !! Nil
}

#| The `model` and `effort` keys a chat message's body sent (api.md §24.2),
#| as sent: a key with null stays, so the runner can tell null from absent.
sub body-asked($body --> Hash) {
    %( <model effort account>.grep({ $body{$_}:exists }).map({ $_ => $body{$_} }) )
}

#| A 400 when the body's `mode` is not a chat mode, else Nil.
sub body-mode($body) {
    my $mode = $body<mode>;
    return Nil without $mode;
    $mode ~~ Str && $mode ∈ @CHAT-MODES
        ?? Nil !! error(400, "mode must be one of: {@CHAT-MODES.join(', ')}.")
}

#| The 409 for a busy main tree: `run` the busy run's id, `run_project` the
#| E13 id of the project it belongs to (api.md §19.5).
sub busy-error(%proj, %other --> Hash) {
    json(409, { error => "Claude is working in {%proj<name>}'s main tree (%other<id>). Wait for its turn to end, or press Stop.",
                run => %other<id>, run_project => %other<project> })
}

#| The name a run is shown by (api.md §27.1): its own name, else its id
#| without the date.
method !shown-run(Str $project, Str $id --> Str) {
    my %p = self!project($project) // return shown-id($id);
    ((self!load(%p, $id) // {})<state> // {})<name> // shown-id($id)
}

sub shown-id(Str $id --> Str) { $id.subst(/^ \d ** 4 '-' \d ** 2 '-' \d ** 2 '-' <?before .>/, '') }

#| E4: apply the body's parameters and skips to the `start`, check the
#| result (and `stages`, api.md §24.2), freeze it into run.tako (write
#| first), then write `run-started`
#| and drive the run in the background. Returns the seq of `run-started`,
#| or an error response.
method !start-run(%proj, %run is copy, $body, :%projects, :%schedule) {
    my $id = %run<id>;
    with body-refusal($body) { return $_ }
    my %framework = self!body-framework(%proj, $body);
    return %framework if %framework<bytes>:exists;
    my $given = $body<parameters> // {};
    my $skip  = $body<skipped>;
    my $budget = $body<budget>;
    if $budget.defined { with budget-problem($budget) { return error(400, $_) } }
    with daily-flag-problem($body) { return error(400, $_) }
    my $stages = $body<stages>;
    if $stages.defined && $stages !~~ Associative {
        return error(400, stages-problem({}, $stages));
    }
    my $ticket = self!body-ticket($body);
    return $ticket if $ticket && ($ticket<bytes>:exists);
    # api.md §45.7: a change at Start, for this run only.
    my $account = self!body-account($body<account>);
    return $account if $account ~~ Associative;
    # api.md §45.2: an unreadable projects.json never falls to default.
    with projects-problem(:$!home) { return error(409, $_) }
    return error(409, 'Run is already running.') unless %run<state><run> eq 'ready';
    # A run that gets a worktree is never refused for a busy tree: its tree is new.
    if !%run<graph> || !wants-worktree(%run<graph>) {
        with self!busy(%proj, $id) { return busy-error(%proj, $_) }
    }
    my $text = start-text(%run, $given.Hash, $skip);
    %run = load-run(repo => %proj<path>, :$id, :$!home, source => $text, handles => self!handles) if $text ne %run<source>;
    return error(400, "Run has problems: {%run<problems>».<message>.join("\n")}") if %run<problems>;
    return error(409, 'Run has no pipeline to start.') without %run<pipeline>;
    # api.md §34.4: the body's `conductor`, else the run file's `start` setting.
    my $conductor = $body<conductor> // %run<start>.conductor;
    with conductor-refusal(%run, $conductor, $stages, $budget) { return error(400, $_) }
    my %session-choice = body-choice($body);
    with session-choice-refusal($conductor, %session-choice) { return error(400, $_) }
    # api.md §24.2: checked against the pipeline that is frozen, before run.tako is written.
    if $stages { with stages-problem(%run<graph>, $stages) { return error(400, $_) } }
    with self!stage-account-refusal($stages) { return $_ }
    with self!daily-refusal(%run<graph>, $body, self!resolve-run-account(%proj, %run<graph><pipeline> // '', $account)<id>) { return $_ }
    my $frozen = frozen-text(%run, repo => %proj<path>, :$!home);
    if $frozen ne (try %run<dir>.add('run.tako').slurp) {
        %run<dir>.add('run.tako').spurt($frozen);
        %run = self!load(%proj, $id);
        return error(409, "Run has problems: {%run<problems>».<message>.join("\n")}") if %run<problems>;
    }
    ignore-runs(%proj<path>);
    my $runner = self!runner(%proj, %run);
    my %parameters = |%run<pipeline>.parameters.grep(*.default.defined).map({ .name => .default }),
                     |%run<start>.values.map({ .name => .value });
    my %e = $runner.start(:%parameters, skip => %run<start>.skip».name,
                          :$conductor, :%session-choice, :%framework, :%projects, handles => self!handles,
                          budget => ($budget // {}).Hash, stages => ($stages // {}).Hash,
                          ticket => ($ticket // {}).Hash, :%schedule, :$account,
                          |(daily-budget => False if ($body<daily_budget> // True) === False));
    CATCH {
        when X::Tako::Conflict { return error(409, .message) }
        when X::Tako::Invalid  { return error(400, .message) }
    }
    self!kick(%proj, $id);
    %e<seq>
}

#| E11: create a run from a template and start it (api.md §9.3). Nothing
#| is written before the checks pass; the folder is built in .tako/tmp/
#| and renamed into .tako/runs/, then E4 starts it. A crash between the
#| two leaves a `ready` run.
method !create(%proj, %req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    self!create-run(%proj, $body)
}

#| E11 from its body. `scheduled` (api.md §44.4): only a template that
#| works in a worktree, its optional interactive blocks switched off.
#| `schedule` (E79): `{id, when}`, frozen in `run-started`; a body's
#| `schedule` is never read. `check` (E76): steps 1 and 3 only, nothing
#| written; Nil when they pass, else the error.
method !create-run(%proj, $body, :%schedule, Bool :$scheduled, Bool :$check) {
    my $name = $body<template>;
    return error(400, 'template must be the name of a template, like {"template": "solo"}.')
        unless $name ~~ Str && $name.chars;
    with body-refusal($body) { return $_ }
    my %given = ($body<parameters> // {}).Hash;
    my $skip  = $body<skipped>;
    my $repo  = %proj<path>;
    my $files = body-attachments($body<attachments>);
    return $files if $files ~~ Associative;
    my $budget = $body<budget>;
    if $budget.defined { with budget-problem($budget) { return error(400, $_) } }
    with daily-flag-problem($body) { return error(400, $_) }
    my $stages = $body<stages>;
    return error(400, stages-problem({}, $stages)) if $stages.defined && $stages !~~ Associative;
    my $account = self!body-account($body<account>);
    return $account if $account ~~ Associative;
    with self!stage-account-refusal($stages) { return $_ }
    # api.md §45.2: an unreadable projects.json never falls to default.
    with projects-problem(:$!home) { return error(409, $_) unless $check }
    # api.md §26.5, §28.7: step 1, never a call to Linear or Jira.
    my $ticket = self!body-ticket($body);
    return $ticket if $ticket && ($ticket<bytes>:exists);
    $!lock.protect: {
        my %framework = self!body-framework(%proj, $body);
        return %framework if %framework<bytes>:exists;
        my @lookup = template-lookup(:$repo, :$!home);
        # The first of the name decides, as in E15: a broken project copy
        # never lets a home or shipped one run in its place (§16.1).
        with @lookup.first({ $_ ~~ Tako::Runs::Broken ?? $name ∈ .names !! .pipeline.name eq $name }) {
            if $_ ~~ Tako::Runs::Broken {
                my $at = .line.defined ?? " (line {.line})" !! '';
                return error(400, "The template \"$name\" does not parse$at — fix it in the builder's Text.");
            }
        }
        my @templates = @lookup.grep(Tako::Runs::Template);
        my $t = @templates.first(*.pipeline.name eq $name)
            // return error(400, "There is no template \"$name\" in {%proj<name>}.");
        return error(400, "The template \"$name\" has no blocks yet.") unless $t.pipeline.blocks;
        return error(400, "Framework %framework<name> does not offer the template $name.")
            unless offers-template(%framework, $name);
        if $scheduled {
            return error(400, "\"$name\" works in your main folder. A schedule starts only pipelines that work in "
                            ~ "their own worktree.") unless wants-worktree($t.pipeline.data);
            $skip = (|($skip // ()), |interactive-optionals(($t.pipeline.data<blocks> // []).list)).unique.Array;
        }
        my $task = $t.pipeline.parameters.first({ .kind eq 'text' && !.default.defined });
        if $task && !(%given{$task.name} // '').trim {
            return error(400, "The task \"{$task.name}\" is empty.");
        }
        # A chat that takes the task gets the files in its first message;
        # any other pipeline gets their paths in `context` (else the task),
        # so its agents read them, and run-started names them (api.md §9.3).
        my $chat = $task && chat-takes(($t.pipeline.data<blocks> // []).list, $task.name);
        my $target = $chat ?? Nil !! $t.pipeline.parameters.first({ .kind eq 'text' && .name eq 'context' });
        if @$files && !$chat && !$target {
            return error(400, "The template \"$name\" has no context parameter to name the attachments in.");
        }
        my $main = !wants-worktree($t.pipeline.data);
        my $given = self!body-projects(%proj, $body<projects>, $name, $main);
        return $given if $given<bytes>:exists;
        my %projects = $given<projects>;
        if $main {
            with self!busy(%proj) { return busy-error(%proj, $_) }
            # Step 2 for every project named (api.md §19.3).
            for %projects.sort(*.key)».value -> $path {
                my %q = id => project-id($path), name => $path.IO.basename, path => $path.IO;
                with self!busy(%q) { return busy-error(%q, $_) }
            }
        }

        # api.md §19.10: the id is free in every project the pipeline names.
        my %values = |$t.pipeline.parameters.grep(*.default.defined).map({ .name => .default }), |%given;
        my %handles = self!handles;
        my @others = named-handles($t.pipeline.data, %values).map({ %handles{$_} }).grep(Str).map(*.IO);
        my $id = self!new-id(%proj, $name, $task ?? %given{$task.name} !! '', :@others, :$ticket);
        my @names = @$files ?? attachment-names(@$files).List !! ();
        if @names && !$chat {
            # Absolute, so a stage in a worktree finds them (api.md §9.3, V14).
            my $line = "Attached files: {@names.map({ runs-dir($repo).add("$id/attachments/$_").absolute }).join(', ')}";
            my $before = (%given{$target.name} // $target.default // '').trim;
            %given{$target.name} = $before ?? "$before\n\n$line" !! $line;
        }
        my $empty = "start $name \{\n\}\n";
        my $start = parse-text($empty, known => %(), library => @templates».pipeline).starts.head;
        my $text = start-text(%( source => $empty, :$start, pipeline => $t.pipeline ), %given, $skip);
        my %run = load-run(:$repo, :$id, :$!home, source => $text, :new, handles => self!handles);
        return error(400, "Run has problems: {%run<problems>».<message>.join("\n")}") if %run<problems>;
        my $frozen = frozen-text(%run, :$repo, :$!home);
        %run = load-run(:$repo, :$id, :$!home, source => $frozen, :new, handles => self!handles);
        return error(400, "Run has problems: {%run<problems>».<message>.join("\n")}") if %run<problems>;
        # Step 3 (api.md §24.2): the stages of the pipeline E11 freezes.
        if $stages { with stages-problem(%run<graph>, $stages) { return error(400, $_) } }
        with conductor-refusal(%run, $body<conductor> // %run<start>.conductor, $stages, $budget) { return error(400, $_) }
        with session-choice-refusal($body<conductor> // %run<start>.conductor, body-choice($body)) { return error(400, $_) }
        return Nil if $check;
        # api.md §32.5: ahead of the week's pace in `pause` mode, nothing is written.
        with self!daily-refusal(%run<graph>, $body, self!resolve-run-account(%proj, $name, $account)<id>) { return $_ }

        ignore-runs($repo);
        runs-dir($repo).mkdir;
        my $tmp = $repo.add(".tako/tmp/$id");
        remove-tree($tmp) if $tmp.e;                        # left by a crash: never renamed
        $tmp.mkdir;
        $tmp.add('run.tako').spurt($frozen);
        save-attachments($tmp, @$files) if @$files;     # the first stage's block-started names them
        $tmp.rename(runs-dir($repo).add($id));
        try $repo.add('.tako/tmp').rmdir;                   # only when empty

        my $r = self!start-run(%proj, self!load(%proj, $id), { framework => %framework<name>,
                                                               |(budget => $budget if $budget.defined),
                                                               |(stages => $stages if $stages),
                                                               |(account => $account with $account),
                                                               |(conductor => $body<conductor> if $body<conductor>.defined),
                                                               |body-choice($body),
                                                               |(daily_budget => False if ($body<daily_budget> // True) === False),
                                                               |(ticket => $body<ticket> if $ticket) }, :%projects, :%schedule);
        $r ~~ Int ?? json(200, { :$id, seq => $r }) !! $r
    }
}

sub remove-tree(IO::Path $p) {
    if $p.d && !$p.l { remove-tree($_) for $p.dir; $p.rmdir } else { $p.unlink }
}

#| Why the run cannot start with CONDUCTOR, or Nil (api.md §34.4): for
#| `session`, the pipeline (its skips and the optional interactive stages
#| off) must be one Claude can conduct, with no `stages` and no `budget`.
sub conductor-refusal(%run, Str $conductor, $stages, $budget --> Str) {
    return Nil unless $conductor eq 'session' && %run<graph>;
    conductor-problem(%run<graph>, (|%run<start>.skip».name, |conductor-skips(%run<graph>)).unique,
                      :$stages, :$budget)
}

#| E4's and E11's run-level `model` and `effort` (api.md §34.4), the keys
#| that were sent (a null effort stays: none).
sub body-choice($body --> Hash) {
    %( <model effort>.grep({ $body{$_}:exists }).map({ $_ => $body{$_} }) )
}

#| Why the run-level CHOICE is refused, or Nil: only a conducted run
#| takes one, with the values of §24.2.
sub session-choice-refusal(Str $conductor, %choice --> Str) {
    return Nil unless %choice;
    return SESSION-CHOICE-ONLY unless $conductor eq 'session';
    choice-problem(%choice)
}

#| Whether an interactive stage among `blocks` (nested ones too) takes the
#| parameter `task` as an input: E11's attachments go to its first message.
sub chat-takes(@blocks, Str $task --> Bool) {
    for @blocks -> $b {
        return True if $b<kind> eq 'stage' && $b<interactive>
                       && ($b<inputs> // []).first({ .<ref> eq $task });
        return True if chat-takes(($b<children> // []).list, $task);
    }
    False
}

#| `<date>-<template>-<slug>`, the slug from the task text (at most 4
#| words; with a ticket, see api.md §26.5); `-2`, `-3` when the folder exists.
#| `others`: the main trees of the projects the pipeline names (api.md
#| §19.10). The id is taken there too when a `tako/<id>` branch, a run
#| folder of that id (its run may make the branch later) or a worktree
#| folder of that id exists: the lazy worktree would refuse it at start.
method !new-id(%proj, Str $template, Str $task, :@others, :$ticket --> Str) {
    # api.md §26.5: with a ticket, its id (one word), then the title's words, else the task's.
    my $words = $ticket ?? ($ticket<id>.lc, slug($ticket<title> // $task, :3words)).grep(*.chars).join('-')
                        !! slug($task, :4words);
    my $base = ("{Date.today}-$template", $words).grep(*.chars).join('-');
    my $runs = runs-dir(%proj<path>);
    my ($id, $n) = $base, 1;
    my &taken = -> IO::Path $p {
        so branch-at($p, worktree-branch($id)) || runs-dir($p).add($id).e
           || worktrees-home($p, home => self!home).add($id).e
    };
    $id = "$base-{++$n}" while $runs.add($id).e || @others.first(&taken);
    $id
}

#| E5: `human-answered`, then the runner acts on it.
method !answer(%proj, %run, $body --> Hash) {
    my ($waiting, $choice, $text) = $body<waiting choice text>;
    return error(400, 'waiting must be the seq of a block-waiting event.') unless $waiting ~~ Int;
    return error(400, 'choice must be a text.') unless $choice ~~ Str;
    return error(400, 'text must be a text.') if $text.defined && $text !~~ Str;
    my $wait = %run<events>.first({ .<seq> == $waiting && .<type> eq 'block-waiting' })
        // return error(409, "Event $waiting is not a block waiting.");
    return error(409, "Block $wait<block> is no longer waiting: the run is {%run<state><run>}.")
        unless %run<state><run> eq any <running waiting paused>;
    my $runner = self!runner(%proj, %run) // return error(409, 'Run has no pipeline.');
    with $runner.refusal($wait<block>, $choice) { return error(409, $_) }
    my @choices = ($wait<choices> // []).list;
    return error(400, "choice must be one of: {@choices.join(', ')}.") unless $choice ∈ @choices;
    my $files = body-attachments($body<attachments>);
    return $files if $files ~~ Associative;
    with body-mode($body) { return $_ }
    return error(400, 'verdict must be a text.') if $body<verdict>.defined && $body<verdict> !~~ Str;
    return error(400, 'The choice answer needs a text.')
        if $choice eq 'answer' && !($text // '').trim && !@$files;
    # A chat's next message edits the working tree: one editing run at a time.
    if ($wait<reason> // '') eq 'turn' && $choice eq 'answer' && !%run<state><worktrees> {
        with self!trees-busy(%proj, %run) { return $_ }
    }
    my %e = $runner.answer(:$waiting, :$choice, |(:$text with $text), files => @$files,
                           |(mode => $_ with $body<mode>), |(verdict => $_ with $body<verdict>),
                           |(answers => $_ with $body<answers>), asked => body-asked($body));
    CATCH {
        when X::Tako::Invalid { return error(400, .message) }
        when X::Tako::Conflict {
            return error(409, .message.starts-with('Another' | 'Wait for') ?? .message
                                                              !! "Block $wait<block> is no longer waiting.");
        }
    }
    self!kick(%proj, %run<id>);
    json(200, { seq => %e<seq> })
}

#| E16 (`chat`): continue a finished stage as a chat; E17 (`interrupt`):
#| stop Claude's current turn (api.md §10.4). The runner writes the
#| event, then acts; the turn is driven in the background.
method !chat-command(%proj, Str $id, Str $block, Str $command, %req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    my $files = body-attachments($body<attachments>);
    return $files if $files ~~ Associative;
    with body-mode($body) { return $_ }
    return error(400, 'text must be a text.') if $body<text>.defined && $body<text> !~~ Str;
    $!lock.protect: {
        my %run = self!load(%proj, $id) // return no-run($id);
        return error(409, "Run $id was imported from a Claude Code session; it is a record "
                          ~ "and cannot be continued.") if %run<state><imported>;
        # Before a runner is made for it: a run in History by hand is not continued.
        return in-history($id) if $command eq 'chat' && by-hand(%run);
        my $runner = self!runner(%proj, %run) // return error(409, 'Run has no pipeline.');
        my %e;
        if $command eq 'chat' {
            unless %run<state><worktrees> {
                with self!trees-busy(%proj, %run) { return $_ }
            }
            %e = $runner.continue-chat($block, text => $body<text> // '', files => @$files,
                                       mode => $body<mode> // 'manual', asked => body-asked($body));
        }
        else { %e = $runner.interrupt($block) }
        CATCH {
            when X::Tako::Invalid  { return error(400, .message) }
            when X::Tako::Conflict { return error(409, .message) }
        }
        self!kick(%proj, $id);
        json(200, { seq => %e<seq> })
    }
}

# --- The result of a run in a worktree (E19 to E22, api.md §11.4) ----------------------

#| E19: `<run>/result.diff`, base → end; `?project=<handle>`: that
#| project's `result.<handle>.diff` (api.md §19.12).
method !result-diff(%proj, Str $id, Str $query = '' --> Hash) {
    my %run = self!load(%proj, $id) // return no-run($id);
    my $project = query-param($query, 'project');
    my $at = result-project(%run, $project);
    return $at if $at<bytes>:exists;
    my $w = %run<state><worktrees>.first({ (.<project> // '') eq ($project // '') });
    my $file = %run<dir>.add($project.defined ?? "result.$project.diff" !! 'result.diff');
    return error(404, "Run $id has no result yet{$project.defined ?? " in $project" !! ''}.") unless $w<end> && $file.f;
    with-headers(response(200, $file.slurp(:bin), 'text/plain; charset=utf-8'), USER-BYTES)
}

#| E20 (GET, `?project=`): can the result be merged now, from git, never
#| stored. E21 (POST, body `project`): `worktree-merged`, the merge, the
#| clean-up. 409 with `dirty`, `conflicts` or `run` in the body when it
#| cannot. Another project's result is judged in its own main tree (§19.12).
method !merge(%proj, Str $id, Bool $post, %req, Str $query = '' --> Hash) {
    my $body = {};
    if $post {
        $body = json-body(%req);
        return $body if $body<bytes>:exists;
    }
    $!lock.protect: {
        my %run = self!load(%proj, $id) // return no-run($id);
        my $at = result-project(%run, $post ?? $body<project> !! query-param($query, 'project'));
        return $at if $at<bytes>:exists;
        my $project = $at<project>;
        my $runner = self!runner(%proj, %run) // return error(409, 'Run has no pipeline.');
        my %where = $project.defined ?? other-project(%run, $project) !! %proj;
        # api.md §29.3: never while a panel action runs in that main tree.
        my $mine = False;
        LEAVE { $!git-lock.protect({ %!git-actions{%where<id>}:delete }) if $mine }
        if $post {
            with $!git-lock.protect({ %!git-actions{%where<id>} }) -> $a {
                return json(409, { error => "Tako is running git $a in {%where<name>}. Merge when it is done.",
                                   git_action => $a });
            }
            $!git-lock.protect({ %!git-actions{%where<id>} = 'merge' });
            $mine = True;
        }
        my $busy = $project.defined ?? self!busy(%where, $id, home => %proj) !! self!busy(%proj, $id);
        my %b = busy => ($busy // {})<id>, busy-project => ($busy // {})<project>;
        my %r = $post ?? $runner.merge(|%b, :$project, project-name => %where<name>,
                                       busy-name => ($busy ?? self!shown-run($busy<project>, $busy<id>) !! Str))
                      !! $runner.merge-check(|%b, :$project);
        CATCH { when X::Tako::Conflict { return json(409, %( error => .message, |.extra )) } }
        return json(200, { seq => %r<seq> }) if $post;
        json(200, %r{<into busy_git conflicts dirty run run_project applied can hand_edits>}:p.Hash)
    }
}

#| E54 (api.md §30.5): run again from a stage. The checks and
#| `run-rewound` are the runner's, under `runner.lock`, through
#| `!with-runner` as E31 and E41; then the run is kicked as E7 does. The
#| background task that drove the run before (a Stop still ending) is
#| waited for first, so no step of the old run lands on the reopened one.
method !rerun(%proj, Str $id, %req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    return error(400, 'Body: block (a stage id), text and force optional.')
        unless $body<block> ~~ Str && (!($body<text>:exists) || $body<text> ~~ Str)
               && (!($body<force>:exists) || $body<force> ~~ Bool);
    my $key = "{%proj<id>}\0$id";
    my $ended = $!lock.protect: {
        my %run = self!load(%proj, $id) // return no-run($id);
        %run<state><run> eq any <finished stopped>
    };
    for ^100 { last unless $ended && $!drive.protect({ so %!drivers{$key}<active> }); sleep 0.1 }
    $!lock.protect: {
        my %run = self!load(%proj, $id) // return no-run($id);
        return error(409, 'An imported session has no worktree snapshots to go back to.') if %run<state><imported>;
        return error(409, "Run again needs the run's own worktree; this run worked in your main folder.")
            unless %run<graph>;
        return json(409, %( error => "Another Tako runner is already running {%run<dir>}. Only one runner may run a run at a time.",
                            code => 'busy' )) if $!drive.protect({ so %!drivers{$key}<active> });
        # The run is driven after: its runner is kept (not !with-runner's one-call runner).
        my %e = self!runner(%proj, %run).rerun(block => $body<block>, |(text => $_ with $body<text>),
                                               force => so $body<force>);
        CATCH {
            when X::Tako::Conflict { return json(409, %( error => .message, |.extra )) }
            when X::Tako::Invalid  { return error(400, .message) }
        }
        self!kick(%proj, $id);
        json(200, { seq => %e<seq> })
    }
}

#| E22 (body `project`, absent: home): `worktree-discarded`, then that
#| worktree and its branch go.
method !discard(%proj, Str $id, %req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    return error(400, 'force must be true or false.') if $body<force>.defined && $body<force> !~~ Bool;
    $!lock.protect: {
        my %run = self!load(%proj, $id) // return no-run($id);
        my $at = result-project(%run, $body<project>);
        return $at if $at<bytes>:exists;
        my $runner = self!runner(%proj, %run) // return error(409, 'Run has no pipeline.');
        my %e = $runner.discard(force => so $body<force>, project => $at<project>);
        CATCH { when X::Tako::Conflict { return json(409, %( error => .message, |.extra )) } }
        json(200, { seq => %e<seq> })
    }
}

# --- The Changes panel (E46 to E53, api.md §29) ------------------------------------------

#| E46 to E53 under one project's `git`; `@p` is the path after it.
method !git-route(%proj, @p, %req, Str $query --> Hash) {
    my $method = %req<method>;
    return $method eq 'GET' ?? self!git-status(%proj, $query) !! error(405, 'Use GET.') unless @p;
    return error(404, 'No such endpoint.') unless @p.elems == 1;
    return ($method eq 'GET' ?? self!git-diff(%proj, $query) !! error(405, 'Use GET.')) if @p[0] eq 'diff';
    return error(404, 'No such endpoint.') unless @p[0] eq any <stage commit fetch pull push draft>;
    return error(405, 'Use POST.') unless $method eq 'POST';
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    @p[0] eq 'draft' ?? self!git-draft(%proj) !! self!git-post(%proj, @p[0], $body)
}

#| The run whose block works in the project's main tree and the start of
#| its working turn (api.md §29.3): `{run, run_project, turn_started}`.
method !git-turn(%proj --> Hash) {
    my %none = run => Nil, run_project => Nil, turn_started => Nil;
    my $b = self!busy(%proj) // return %none;
    my %p = self!project($b<project>) // return %none;
    my %run = self!load(%p, $b<id>) // return %none;
    %( run => $b<id>, run_project => $b<project>, turn_started => turn-start(%run<events>) )
}

#| The E46 body (api.md §29.4): git's part, the turn, the panel action.
method !git-body(%proj, Int $log = 10, :%turn = self!git-turn(%proj) --> Hash) {
    my %git = git-status(%proj<path>, panel-env(%proj<path>), :$log, turn-started => %turn<turn_started>);
    %( |%git, |%turn, git_action => $!git-lock.protect({ %!git-actions{%proj<id>} }) )
}

#| E46: `?log=N`, 1 to 50 (default 10).
method !git-status(%proj, Str $query --> Hash) {
    my $log = query-param($query, 'log') // '10';
    return error(400, 'log must be a number from 1 to 50.') unless $log ~~ /^ \d ** 1..2 $/ && 1 <= +$log <= 50;
    CATCH { when X::Tako::Git { return json(.status, .body) } }
    json(200, self!git-body(%proj, +$log))
}

#| E47: one listed file's diff as text, staged (`staged=1`) or not.
method !git-diff(%proj, Str $query --> Hash) {
    my $path = query-param($query, 'path') // return error(400, 'Name the file: ?path=src/app.ts.');
    CATCH { when X::Tako::Git { return json(.status, .body) } }
    my %env = panel-env(%proj<path>);
    my %file = listed-file(git-status(%proj<path>, %env, :log(1)), $path);
    with-headers(response(200, git-file-diff(%proj<path>, %env, %file, staged => (query-param($query, 'staged') // '') eq '1'),
                          'text/plain; charset=utf-8'), USER-BYTES)
}

#| Why the body of E48 or E49 cannot be used, or Nil.
sub git-body-refusal(Str $action, $body) {
    if $action eq 'stage' {
        return error(400, 'paths must be a list of file names, like ["src/app.ts"].')
            unless $body<paths> ~~ Positional && $body<paths> && $body<paths>.all ~~ Str;
        return error(400, 'staged must be true or false.') unless $body<staged> ~~ Bool;
    }
    if $action eq 'commit' {
        my $m = $body<message>;
        return error(400, 'Write a commit message first.') unless $m ~~ Str && $m.trim.chars;
        return error(400, 'The commit message is longer than 65536 characters.') if $m.trim.chars > 65536;
    }
    Nil
}

#| E48 to E52: one panel action per project, never during E21 there. The
#| flag is taken under $!lock; git runs outside it (a commit may take
#| 300 s). Answers the fresh E46 body.
method !git-post(%proj, Str $action, $body --> Hash) {
    with git-body-refusal($action, $body) { return $_ }
    my %turn;
    $!lock.protect: {
        %turn = self!git-turn(%proj);
        $!git-lock.protect: {
            with %!git-actions{%proj<id>} -> $a {
                return json(409, { error => $a eq 'merge'
                                       ?? "Tako is merging a result into {%proj<name>}. Wait for it to finish."
                                       !! "Tako is already running git $a in {%proj<name>}. Wait for it to finish.",
                                   git_action => $a });
            }
            %!git-actions{%proj<id>} = $action;
        }
    }
    with self!git-acting(%proj, $action, $body, %turn) { return $_ }
    CATCH { when X::Tako::Git { return json(.status, .body) } }
    json(200, self!git-body(%proj))
}

#| The action after its flag is taken; gives the flag back however it
#| ends. Nil, or the refusal.
method !git-acting(%proj, Str $action, $body, %turn) {
    LEAVE { $!git-lock.protect({ %!git-actions{%proj<id>}:delete }) }
    CATCH { when X::Tako::Git { return json(.status, .body) } }
    my $dir = %proj<path>;
    my %env = panel-env($dir);
    my %status = git-status($dir, %env, turn-started => %turn<turn_started>);
    if $action eq 'stage' { listed-file(%status, $_) for $body<paths>.list }
    writable(%status, %proj<name>) unless $action eq 'fetch';
    given $action {
        when 'stage'  { stage-files($dir, %env, %status, $body<paths>.list, staged => $body<staged>, :%turn) }
        when 'commit' { commit-staged($dir, %env, %status, $body<message>, home => self!home) }
        when 'fetch'  { fetch-upstream($dir, %env, %status) }
        when 'pull'   {
            if %turn<run> {
                my $chat = $!lock.protect({ self!shown-run(%turn<run_project>, %turn<run>) });
                return json(409, { error => "Claude is working in the main folder (chat $chat). Pull waits until its turn ends.",
                                   run => %turn<run>, run_project => %turn<run_project> });
            }
            pull-ff($dir, %env, %status);
        }
        when 'push'   { push-upstream($dir, %env, %status) }
    }
    Nil
}

#| E53: one draft per project at a time.
method !git-draft(%proj --> Hash) {
    $!git-lock.protect: {
        return error(409, "A draft is already being written for {%proj<name>}.") if %!drafts{%proj<id>};
        %!drafts{%proj<id>} = True;
    }
    self!git-drafting(%proj)
}

#| E53 after its flag is taken; gives the flag back however it ends.
method !git-drafting(%proj --> Hash) {
    LEAVE { $!git-lock.protect({ %!drafts{%proj<id>}:delete }) }
    CATCH { when X::Tako::Git { return json(.status, .body) } }
    my %env = panel-env(%proj<path>);
    # api.md §40.1: the live `no_coauthor` of the project's main folder.
    my %settings = attribution-settings(resolve-switches(main => %proj<path>.IO, home => self!home)<switches>);
    # api.md §45.2: Tako's own small calls run on the project's account.
    my %account = self!project-launch(%proj);
    return error(409, %account<error>) if %account<error>;
    my %r = draft-message(@!claude, %proj<path>, %env, git-status(%proj<path>, %env), home => self!home, :%settings, :%account);
    %r<error> ?? error(500, %r<error>) !! json(200, %r)
}

# --- The Files tab (E90 to E94, api.md §49) ---------------------------------------------

#| RESPONSE with header LINES after its status line.
sub with-headers(%r, @lines --> Hash) {
    my $b = %r<bytes>;
    my $i = (^($b.elems - 1)).first({ $b[$_] == 13 && $b[$_ + 1] == 10 }) // return %r;
    %( |%r, bytes => $b.subbuf(0, $i + 2) ~ @lines.map({ "$_\r\n" }).join.encode('latin-1') ~ $b.subbuf($i + 2) )
}

my constant MONTHS = <Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec>;

#| An event's day as the panel says it: "3 Dec".
sub day-of(%e --> Str) {
    my $t = (try DateTime.new(%e<time> // '')) // return 'an earlier day';
    "{$t.day} {MONTHS[$t.month - 1]}"
}

#| E90 to E94 (api.md §49) under a run (`id`) or a project (`id` undefined);
#| `@p` is the path after `files`. GET only, never under $!lock; every
#| answer carries `X-Content-Type-Options: nosniff`.
method !files-route(%proj, $id, @p, %req, Str $query --> Hash) {
    with-headers(self!files-answer(%proj, $id, @p, %req, $query), ('X-Content-Type-Options: nosniff',))
}

method !files-answer(%proj, $id, @p, %req, Str $query --> Hash) {
    # §49.2: a page of another site must not read (or show) a repository's files.
    with %req<headers><sec-fetch-site> {
        return error(403, 'Tako answers only its own page; a request from another site is refused.')
            if .lc eq 'cross-site' | 'same-site';
    }
    my $what = @p[0] // '';
    return error(404, 'No such endpoint.')
        unless @p.elems <= 1 && ($what eq any('', 'file', 'image', 'search') || ($what eq 'changes' && $id.defined));
    return error(405, 'Use GET.') unless %req<method> eq 'GET';
    CATCH { when X::Tako::Git { return json(.status, .body) } }
    my %t = self!files-tree(%proj, $id, query-param($query, 'project'));
    return %t if %t<bytes>:exists;
    return self!files-changes(%t) if $what eq 'changes';
    return json(409, { error => %t<gone-text>, gone => %t<gone> }) if %t<gone>;
    my $root = %t<root>;
    given $what {
        when '' {
            my $dir = query-param($query, 'dir') // '';
            if $dir.chars {
                with path-problem($dir) { return error(400, $_) }
            }
            my %listing = tree-listing($root);
            if $dir.chars {
                check-folder($root, $dir, %listing);
                check-inside($root, $dir);
            }
            my %changes = tree-changes($root, %listing, base => %t<base>, links => %t<links>);
            my %f = folder-entries($root, $dir, %listing, ignored-listing($root), %changes);
            return json(200, %( root => $root.absolute, tree => %t<tree>, project => %t<project>, :$dir,
                                entries => %f<entries>, changed_total => %changes.elems, truncated => %f<truncated> ));
        }
        when 'file' | 'image' {
            my $path = query-param($query, 'path') // return error(400, 'Name the file: ?path=src/app.ts.');
            with path-problem($path) { return error(400, $_) }
            my %listing = tree-listing($root);
            if $what eq 'image' {
                my %img = image-file($root, $path, %listing);
                return with-headers(response(200, %img<bytes>, %img<type>),
                                    ('Content-Security-Policy: sandbox', 'Cache-Control: no-store'));
            }
            my %changes = tree-changes($root, %listing, base => %t<base>, links => %t<links>);
            return json(200, file-view($root, $path, %listing, %changes));
        }
        when 'search' {
            my $q = query-param($query, 'q');
            with query-problem($q) { return error(400, $_) }
            return json(200, search-tree($root, $q, case => (query-param($query, 'case') // '') eq '1',
                                         links => %t<links>));
        }
    }
    error(404, 'No such endpoint.')
}

#| The tree of a run or a project (api.md §49.1): `root`, `tree`
#| (worktree or main), `project` (the handle, or Nil), `key` ('' home),
#| `base`, `links`, `run`, `wt` (the fold's worktree entry); a run whose
#| tree is gone has `gone` and `gone-text`. An error answer for an
#| unknown run or project.
method !files-tree(%proj, $id, $handle --> Hash) {
    return %( root => %proj<path>, tree => 'main', project => Any, key => '', base => Str, links => [],
              gone => Any ) without $id;
    my %run = self!load(%proj, $id) // return no-run($id);
    my %s = %run<state>;
    return error(404, "Run $id has no project $handle.")
        if $handle.defined && !((%s<projects> // {}){$handle}:exists);
    my $key = $handle // '';
    my %base = :%run, project => $handle // Any, :$key, base => Str, links => [], tree => Any, wt => Any;
    return %( |%base, gone => 'none', gone-text => 'An imported run has no files in Tako.') if %s<imported>;
    return %( |%base, gone => 'none', gone-text => 'This run has no files yet.') if %s<run> eq 'ready';
    my @wt = %run<events>.grep({ .<type>.starts-with('worktree-') && (.<project> // '') eq $key });
    my $at = @wt.first(*<type> eq 'worktree-created', :k, :end);
    without $at {
        my $root = $handle.defined ?? other-project(%run, $handle)<path> !! %proj<path>;
        return %( |%base, :$root, tree => 'main', gone => Any );
    }
    my %created = @wt[$at];
    my @later = @wt[$at ^.. *];
    my $root = %created<path>.IO;
    my %tree = |%base, :$root, tree => 'worktree', base => %created<base>,
               links => linked-paths((%created<setup> // []).list).Array,
               wt => (%s<worktrees> // []).first({ (.<project> // '') eq $key }) // Any;
    with @later.first(*<type> eq 'worktree-discarded') -> %d {
        return %( |%tree, gone => 'discarded',
                  gone-text => "This run's worktree is gone: it was discarded on {day-of(%d)}. Its changes are kept as diffs." );
    }
    with @later.first(*<type> eq 'worktree-merged') -> %m {
        return %( |%tree, gone => 'merged',
                  gone-text => "This run's worktree is gone: it was merged into {%m<into> // 'main'} on {day-of(%m)}. "
                             ~ 'Its changes are kept as diffs.' ) if @later.first(*<type> eq 'worktree-removed');
    }
    return %( |%tree, gone => 'missing',
              gone-text => "This run's worktree folder is missing. Tako makes it again before the next stage." )
        unless $root.d;
    %( |%tree, gone => Any )
}

#| E94 (api.md §49.6): "changed by", folded from the run's diffs and
#| streams; what is changed now from git while the tree is there, else
#| from the run's end commit and result diff.
method !files-changes(%t --> Hash) {
    my %run = %t<run>;
    my %s = %run<state>;
    my $key = %t<key>;
    my ($diffs, $streams) = run-files(%run<dir>);
    my (%now, @after, @working);
    my $root = %t<root>;
    if !%t<gone> {
        my %listing = tree-listing($root);
        %now = tree-changes($root, %listing, base => %t<base>, links => %t<links>).map({ .key => (.value eq 'conflict' ?? 'modified' !! .value) });
        @after = worktree-changes($root, links => %t<links>.list) if %t<tree> eq 'worktree' && ((%t<wt> // {})<state> // '') eq 'committed';
        for (%s<blocks> // {}).kv -> $block, $b {
            next unless $b<state> eq 'running' || ($b<chat> && (%s<chat-working> // '') eq $block);
            next unless ($b<project> // '') eq $key && $b<exec>;
            @working.push: %( :$block, exec => +$b<exec>, turn => ($b<chat> ?? $b<turn> !! Any),
                              from => ($b<chat> ?? (($b<turn-start> // {})<stream> // 0) !! 0) );
        }
    }
    elsif %t<gone> eq 'merged' | 'discarded' {
        my $file = %run<dir>.add($key eq '' ?? 'result.diff' !! "result.$key.diff");
        my %from-diff = $file.f ?? diff-now($file.slurp(:enc<utf8-c8>)) !! {};
        with %run<events>.first({ .<type> eq 'worktree-committed' && (.<project> // '') eq $key }, :end) -> %c {
            %now{$_} = %from-diff{$_} // 'modified' for (%c<files> // []).list;
        }
    }
    my @roots = ($root.defined ?? ($root.IO.absolute, ((try $root.IO.resolve.absolute) // Empty)) !! ()).unique;
    my @files = changed-by(%run<events>, graph => %run<graph> // {}, :$key, main => (%t<tree> // '') eq 'main',
                           diffs => $diffs, streams => $streams, :@roots, :%now, :@after,
                           working => @working.sort(*<block>));
    json(200, %( tree => %t<tree>, gone => %t<gone>, project => %t<project>, files => @files.Array ))
}

# --- History (E31, E32, api.md §17) ---------------------------------------------------

#| Whether the run was put in History by hand (`run-archived` last).
sub by-hand(%run --> Bool) { ((%run<state><archived> // {})<by> // '') eq 'user' }

sub in-history(Str $id --> Hash) { error(409, "Run $id is in History. Restore it first.") }

#| Why E31 does not archive the run (api.md §17.2), or Nil.
sub archive-refusal(Str $id, %s) {
    return error(409, "Run $id is still %s<run>. Stop it first.") if %s<run> eq any <running waiting paused>;
    return error(409, "Run $id is already in History.") if %s<archived>;
    return json(409, { error => "Run $id has a result to merge. Merge or discard it — either sends it to History.",
                       result => True }) if has-result(%s<worktrees>);
    return error(409, "Run $id is still committing its result. Try again in a moment.")
        if (%s<worktrees> // []).first(*<state> eq 'open');
    Nil
}

#| E31: `run-archived` or `run-restored`, written through the run's
#| runner (`runner.lock`), as E21 and E22 do.
method !archive-run(%proj, Str $id, Bool $restore, %req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    $!lock.protect: {
        my %run = self!load(%proj, $id) // return no-run($id);
        if $restore { return error(409, "Run $id is not in History.") unless %run<state><archived> }
        else        { with archive-refusal($id, %run<state>) { return $_ } }
        my %e = self!with-runner(%proj, %run, *.archive(:$restore));
        CATCH { when X::Tako::Conflict { return error(409, .message) } }
        json(200, { seq => %e<seq> })
    }
}

#| Calls `&act` with the run's runner. A `ready` run (or one without a
#| graph) gets a runner for this call only, released after: a ready run
#| follows its template, so E4 must build its runner from the graph of then.
#| So does a `finished` or `stopped` run with no runner held (api.md §42.4):
#| a side event (E31, E41, E42, E71) leaves no runner open and
#| `runner.lock` free.
method !with-runner(%proj, %run, &act) {
    with $!lock.protect({ %!runners{"{%proj<id>}\0{%run<id>}"} }) { return act($_) }
    if %run<graph> && %run<state><run> ∉ <ready finished stopped> { return act(self!runner(%proj, %run)) }
    my $runner = Tako::Runner.new(dir => %run<dir>, project => %proj<path>, graph => %run<graph> // {},
                                  home => ($!home // $*HOME).IO);
    LEAVE { $runner.release if $runner }
    act($runner)
}

#| E32 moves files only inside `.tako/` (one rename in one folder tree):
#| a `.tako/archive` that is a link or not a folder is refused, nothing moved.
sub archive-dir-refusal(IO::Path $dir) {
    return Nil unless $dir.l || ($dir.e && !$dir.d);
    error(409, ".tako/archive is {$dir.l ?? 'a link' !! 'not a folder'}; Tako moves pipelines only inside .tako/. "
               ~ "Make .tako/archive a plain folder, then try again.")
}

#| E32 archive: `.tako/<file>` to `.tako/archive/`, as `<stem>.2.tako`,
#| `.3`… when the name is taken. One rename, under the lock.
method !archive-template(%proj, Str $name, %req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    return error(404, "There is no template \"$name\".") unless is-name($name);
    my $repo = %proj<path>;
    $!lock.protect: {
        my @infos = template-infos(:$repo, :$!home);
        my %t = @infos.first(*<name> eq $name) // return error(404, "There is no template \"$name\".");
        return error(409, "The template \"$name\" is {%t<source> eq 'home' ?? 'in ~/.tako' !! 'shipped with Tako'}"
                          ~ " and is not a file of this project; only .tako/ files go to History.")
            unless %t<source> eq 'repository';
        my $from = $repo.add(%t<file>);
        return error(409, "The file %t<file> is the contracts file and does not go to History.")
            if $from.basename eq 'agents.tako';
        my @names = @infos.grep(*<file> eq %t<file>).map(*<name>);
        my $dir = $repo.add('.tako/archive');
        with archive-dir-refusal($dir) { return $_ }
        $dir.mkdir;
        my $stem = $from.basename.subst(/ '.tako' $ /, '');
        my ($to, $n) = $dir.add($from.basename), 1;
        $to = $dir.add("{$stem}.{++$n}.tako") while $to.e;
        $from.rename($to, :createonly);
        json(200, { file => ".tako/archive/{$to.basename}", names => @names.Array })
    }
}

#| E32 restore: `.tako/archive/<file>` back to `.tako/<stem>.tako`; 409
#| when that file exists, nothing moved.
method !restore-template(%proj, Str $file, %req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    my $missing = error(404, "There is no archived pipeline $file.");
    return $missing unless $file ~~ /^ <-[/\\:\0]>+ '.tako' $/ && !$file.starts-with('.');
    my $repo = %proj<path>;
    $!lock.protect: {
        with archive-dir-refusal($repo.add('.tako/archive')) { return $_ }
        my $from = $repo.add(".tako/archive/$file");
        return $missing unless $from.f;
        my $stem = restore-stem($file);
        my $to = $repo.add(".tako/$stem.tako");
        return error(409, "There is a .tako/$stem.tako already. Archive it first, or rename its pipeline in Text.")
            if $to.e;
        $from.rename($to, :createonly);
        my @names = template-infos(:$repo, :$!home).grep(*<file> eq ".tako/$stem.tako").map(*<name>);
        json(200, { file => ".tako/$stem.tako", names => @names.Array })
    }
}

#| E18 (api.md §10.6, ADR-049): one attachment as stored. An image only
#| when its first bytes say so, shown inline; anything else a download as
#| application/octet-stream, so no HTML or SVG runs at Tako's origin. Every
#| answer carries nosniff and `Content-Security-Policy: sandbox`.
method !attachment(%proj, Str $id, Str $name --> Hash) {
    with-headers(self!attachment-answer(%proj, $id, $name), USER-BYTES)
}

method !attachment-answer(%proj, Str $id, Str $name --> Hash) {
    my %run = self!load(%proj, $id) // return no-run($id);
    my $missing = error(404, "Run $id has no attachment $name.");
    return $missing unless plain-file-name($name);
    my $file = %run<dir>.add("attachments/$name");
    return $missing unless $file.f;
    my $bytes = $file.slurp(:bin);
    with image-kind($bytes) { return response(200, $bytes, "image/{$_}") }
    with-headers(response(200, $bytes, 'application/octet-stream'), ("Content-Disposition: attachment; filename=\"$name\"",))
}

#| E6 to E8: the runner writes one event, then acts (stop ends the
#| running stages' processes itself).
#| E7 passes the body's `budget` on when it has one (api.md §23.4).
method !control(%proj, %run, Str $command, $body = {} --> Hash) {
    my $runner = self!runner(%proj, %run) // return error(409, "Run is {%run<state><run>}; it has no pipeline.");
    my %e = do given $command {
        when 'pause'  { $runner.pause }
        when 'resume' { $runner.resume(|(budget => $body<budget> if $body<budget>:exists),
                                       |(daily_budget => $body<daily_budget> if $body<daily_budget>:exists)) }
        when 'stop'   { $runner.stop }
    };
    CATCH {
        when X::Tako::Conflict { return error(409, .message) }
        when X::Tako::Invalid  { return error(400, .message) }
    }
    self!kick(%proj, %run<id>) if $command eq 'resume';
    json(200, { seq => %e<seq> })
}

#| The one Runner of a run, keyed by project and run id; Nil when run.tako
#| gives no pipeline.
method !runner(%proj, %run) {
    my $key = "{%proj<id>}\0{%run<id>}";
    $!lock.protect: {
        %!runners{$key} //= do {
            return Nil without %run<graph>;
            Tako::Runner.new(dir => %run<dir>, project => %proj<path>, :worktrees, graph => %run<graph>,
                             contracts => %run<contracts>, :@!claude, :$!chat-idle, :&!clock,
                             home => ($!home // $*HOME).IO)
        }
    }
}

#| Drives a run in the background until it waits, finishes or stops. A
#| kick while it drives makes it look again when it is done.
method !kick(%proj, Str $id) {
    my $key = "{%proj<id>}\0$id";
    my $runner = $!lock.protect({ %!runners{$key} }) // return;
    my $go = $!drive.protect: {
        my $d = %!drivers{$key} //= { active => False, again => False };
        $d<again> = True;
        $d<active> ?? False !! ($d<active> = True)
    };
    return unless $go;
    start {
        loop {
            $!drive.protect: { %!drivers{$key}<again> = False };
            try { $runner.run; CATCH { default { note "Tako server: {%proj<name>}: run $id: {.message}" } } }
            last if $!drive.protect: {
                my $d = %!drivers{$key};
                $d<active> = False unless $d<again>;
                !$d<active>
            };
        }
        self!arm-reset(%proj, $id, $runner);
    }
}

#| A run paused at its `five_hour` budget resumes by itself at `resumes_at`
#| (api.md §23.4, #2), one at the daily budget too (§32.5): one timer per `run-paused`. When it fires, the runner
#| writes `run-resumed` only if that pause still holds (a Stop or a Resume
#| before then wrote over it), then the run is driven. A run recovered
#| after a restart is driven, pauses again as the log says, and is armed
#| here; a time already past fires at once.
method !arm-reset(%proj, Str $id, $runner) {
    my $due = $runner.reset-due // return;
    my $key = "{%proj<id>}\0$id";
    return if $!drive.protect: {
        (%!resets{$key} // 0) == $due<seq> ?? True !! do { %!resets{$key} = %!armed{$key} = $due<seq>; False }
    };
    &!timer(max(0, $due<at>.Instant - now).Real, {
        $!drive.protect: { %!armed{$key}:delete if (%!armed{$key} // 0) == $due<seq> };
        my $e = try $!lock.protect({ $runner.window-reset($due<seq>) });
        note "Tako server: {%proj<name>}: run $id: $!" if $!;
        self!kick(%proj, $id) if $e;
    });
}

# --- Schedules (E75 to E79, api.md §44) -------------------------------------------------

method !schedule-route(@p, %req --> Hash) {
    my $method = %req<method>;
    if @p.elems == 1 {
        return self!schedules if $method eq 'GET';
        return self!save-schedule(%req) if $method eq 'POST';
        return error(405, 'Use GET or POST.');
    }
    return error(404, 'No such endpoint.') unless @p.elems == 3 && @p[2] eq any <switch delete fire>;
    return error(405, 'Use POST.') unless $method eq 'POST';
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    given @p[2] {
        when 'switch' { self!switch-schedule(@p[1], $body) }
        when 'delete' { self!delete-schedule(@p[1]) }
        default       { self!fire(@p[1]) }
    }
}

method !agents(--> IO::Path) { $!launch-agents // self!home.add('Library/LaunchAgents') }

#| Writes the schedule's plist and loads it (api.md §44.2): `{installed, error?}`.
method !install(%s --> Hash) {
    install-schedule(%s, agents => self!agents, home => self!home, :$!checkout, env => %*ENV.Hash,
                     port => self.port, :@!launchctl)
}

#| The schedules, or a 409 when schedules.json does not parse: no write
#| replaces a file it cannot read (as rules.json, §41).
method !read-schedules {
    my $s = try read-schedules(home => self!home);
    $s.defined ?? $s !! error(409, $!.message)
}

sub no-schedule(Str $id --> Hash) { error(404, "There is no schedule $id.") }

#| A schedule's project as the server uses one, from its main folder.
sub schedule-project(%s --> Hash) {
    my $path = %s<project>.IO;
    %( id => project-id(%s<project>), name => $path.basename, :$path )
}

#| A run's facts as E75's `last` shows them (§15.1): the E33 row.
sub shown-facts(%f --> Hash) { my %x = %f; %x<resume-of>:delete; %x }

#| What E75 and E33 both show of each schedule (api.md §44.6, §46.2), in
#| E75's order (project name, then time): `{s, p, installed, history,
#| last, budget_pauses}`. `last` is the newest history entry, with `facts`
#| (§15.1) for `fired`. `budget_pauses`: the daily budget of the account
#| its fires use (E79's, §45.2) is in `pause` mode (§46.1). projects.json
#| and daily-budget.json are read again only when they change. One fold
#| for both endpoints, so the two never disagree.
method !schedule-facts(@all, @log --> List) {
    my $home = self!home;
    my $projects = $!attention.file-memo(projects-file($home), { projects-json($home) });
    my $budgets  = $!attention.file-memo(daily-budget-file($home), { daily-budget-json($home) });
    my %runs;
    @all.map(-> %s {
        my %p = schedule-project(%s);
        %runs{%s<project>} //= (%p<path>.d ?? $!attention.started-runs(%p<path>) !! ()).List;
        my @mine = %runs{%s<project>}.grep({ ((.<facts><schedule> // {})<id> // '') eq %s<id> });
        my @history = schedule-history(@mine, @log.grep({ (.<schedule> // '') eq %s<id> }));
        my $last = @history.head;
        $last = %( |$last, facts => shown-facts(@mine.first(*<id> eq $last<run>)<facts>) )
            if $last && $last<outcome> eq 'fired';
        my $path = %p<path>.Str;
        my $account = resolve-account(pipeline => pipeline-account($path, %s<pipeline>, :$home, json => $projects),
                                      project => project-account($path, :$home, json => $projects))<id>;
        %( :%s, :%p, :@history, last => $last // Any, installed => plist-path(self!agents, %s<id>).e,
           budget_pauses => read-daily-budget(:$home, :$account, json => $budgets)<mode> eq 'pause' )
    }).sort({ .<p><name>, .<s><time> }).List
}

#| E75 (api.md §44.6).
method !schedules(--> Hash) {
    my $all = self!read-schedules;
    return $all if $all ~~ Associative;
    my @out = self!schedule-facts($all.list, read-schedule-log(home => self!home)).map(-> %r {
        my %s = %r<s>;
        my %p = %r<p>;
        %( |(%s<id pipeline parameters skipped days time budget on>:p), project => %p<id>,
           # api.md §45.6: the account its fires use, as E79 resolves it.
           account => (projects-problem(home => self!home) ?? Any !! self!resolve-run-account(%p, %s<pipeline>, Nil)<id>),
           installed => %r<installed>, budget_pauses => %r<budget_pauses>,
           next => do { my $n = next-fire(%s, &!clock()); $n ?? $n.Str !! Any },
           last => %r<last>, history => %r<history>.head(10).Array )
    });
    json(200, { schedules => @out.Array })
}

#| E33's `schedules` and `schedules_error` (api.md §46.2): each schedule's
#| facts as E75 has them, `last` without `facts`. A schedules.json that
#| does not read gives E75's 409 text and no schedules. The files are
#| read again only when their size, modified or changed time changes. E33 never
#| fails for a schedule.
method !schedule-brief(--> Hash) {
    my $home = self!home;
    my %f = $!attention.file-memo(schedules-file($home), {
        my $s = try read-schedules(:$home);
        $s.defined ?? %( schedules => $s ) !! %( error => $!.message )
    });
    return %( schedules => [], schedules_error => %f<error> ) with %f<error>;
    my @log = $!attention.file-memo(schedule-log-file($home), { read-schedule-log(:$home) }).list;
    my @rows = self!schedule-facts(%f<schedules>.list, @log).map(-> %r {
        %( |(%r<s><id pipeline days time on>:p), project => %r<p><id>, installed => %r<installed>,
           budget_pauses => %r<budget_pauses>,
           last => (%r<last> ?? %r<last>.grep(*.key ne 'facts').Hash !! Any) )
    });
    CATCH { default { return %( schedules => [], schedules_error => "The schedules cannot be read: {.message}" ) } }
    %( schedules => @rows.Array, schedules_error => Any )
}

#| E76 (api.md §44.7): checks the body as E11 steps 1 and 3 would, writes
#| schedules.json, then the plist, then launchctl.
method !save-schedule(%req --> Hash) {
    my $body = json-body(%req);
    return $body if $body<bytes>:exists;
    my $pid = $body<project>;
    return error(400, 'project must be a project id, like "-Users-you-dev-shop".') unless $pid ~~ Str && $pid.chars;
    my %proj = self!project($pid) // return error(404, "There is no project $pid.");
    my $id = $body<id>;
    if $id.defined {
        return error(400, 'id must be the id of a schedule, like "shop-update-docs-0700".') unless $id ~~ Str;
        my $all = self!read-schedules;
        return $all if $all ~~ Associative;
        return no-schedule($id) unless $all.first(*<id> eq $id);
    }
    my $name = $body<pipeline>;
    return error(400, 'pipeline must be the name of a template, like {"pipeline": "update-docs"}.')
        unless $name ~~ Str && $name.chars;
    with days-problem($body<days>) { return error(400, $_) }
    with time-problem($body<time>) { return error(400, $_) }
    return error(400, 'A schedule needs a budget: a share of the 5-hour window, dollars, or both.')
        unless $body<budget> ~~ Associative && $body<budget>.elems;
    with budget-problem($body<budget>) { return error(400, $_) }
    with body-refusal($body) { return $_ }
    my %e11 = template => $name, parameters => ($body<parameters> // {}).Hash,
              skipped => ($body<skipped> // []).Array, budget => $body<budget>.Hash, conductor => 'tako';
    with self!create-run(%proj, %e11, :scheduled, :check) { return $_ }
    my $path = %*ENV<PATH> // '';
    return error(400, "raku is not on the PATH Tako would record ($path). Start Tako from Tako.app or from a "
                    ~ "terminal where raku runs.") unless find-in-path('raku', $path);
    my $claude = (%*ENV<TAKO_CLAUDE> // 'claude').words.head // 'claude';
    my $warning = find-in-path($claude, $path) ?? Nil
        !! "Claude Code ($claude) is not on the PATH Tako records ($path): the run cannot start until it is.";
    $!schedules-lock.protect: {
        my $all = self!read-schedules;
        return $all if $all ~~ Associative;
        my @all = $all.list;
        my $old = $id.defined ?? (@all.first(*<id> eq $id) // return no-schedule($id)) !! Nil;
        my %s = id => $old ?? $old<id> !! schedule-id(%proj<name>, $name, $body<time>, @all».<id>),
                project => %proj<path>.Str, pipeline => $name, parameters => %e11<parameters>,
                skipped => %e11<skipped>, days => $body<days>, time => $body<time>, budget => %e11<budget>,
                on => $old ?? so $old<on> !! True,
                created => $old ?? $old<created> !! DateTime.now.truncated-to('second').Str;
        write-schedules($old ?? @all.map({ .<id> eq %s<id> ?? %s !! $_ }) !! (|@all, %s), home => self!home);
        my %i = %s<on> ?? self!install(%s) !! %( installed => plist-path(self!agents, %s<id>).e );
        json(200, %( id => %s<id>, |%i, |(warning => $warning with $warning) ))
    }
}

#| E77 (api.md §44.8): off writes the file, boots out, removes the plist;
#| on writes the file, the plist, then bootstraps it.
method !switch-schedule(Str $id, $body --> Hash) {
    return error(400, 'on must be true or false, like {"on": false}.') unless $body<on> ~~ Bool;
    $!schedules-lock.protect: {
        my $all = self!read-schedules;
        return $all if $all ~~ Associative;
        my @all = $all.list;
        my %s = @all.first(*<id> eq $id) // return no-schedule($id);
        %s<on> = $body<on>;
        write-schedules(@all.map({ .<id> eq $id ?? %s !! $_ }), home => self!home);
        return json(200, { on => True, |self!install(%s) }) if %s<on>;
        remove-schedule-agent($id, agents => self!agents, :@!launchctl);
        json(200, { on => False, installed => False })
    }
}

#| E78 (api.md §44.8): boots out, removes the plist, then the entry. The
#| runs it started keep `schedule`; the schedule log keeps its lines.
method !delete-schedule(Str $id --> Hash) {
    $!schedules-lock.protect: {
        my $all = self!read-schedules;
        return $all if $all ~~ Associative;
        return no-schedule($id) unless $all.first(*<id> eq $id);
        remove-schedule-agent($id, agents => self!agents, :@!launchctl);
        write-schedules($all.grep(*<id> ne $id), home => self!home);
        json(200, { deleted => $id })
    }
}

#| E79 (api.md §44.9): the rules of §44.4 under one lock per schedule. A
#| skip or a failure is one line of the schedule log, written before the answer.
method !fire(Str $id --> Hash) {
    my $lock = $!schedules-lock.protect: { %!fire-locks{$id} //= Lock.new };
    $lock.protect: {
        my $all = self!read-schedules;
        return $all if $all ~~ Associative;
        my %s = $all.first(*<id> eq $id) // return no-schedule($id);
        my %out = self!fire-outcome(%s);
        log-schedule(%( schedule => $id, |(%out<outcome why run error>:p).grep(*.value.defined) ), home => self!home)
            unless %out<outcome> eq 'fired';
        json(200, %out)
    }
}

method !fire-outcome(%s --> Hash) {
    return %( outcome => 'skipped', why => 'off' ) unless %s<on>;
    my %proj = schedule-project(%s);
    return %( outcome => 'failed', error => "There is no project {%proj<id>}: {%proj<path>} is gone or no git repository." )
        unless is-project(%proj<path>);
    my @mine = $!attention.started-runs(%proj<path>).grep({ ((.<facts><schedule> // {})<id> // '') eq %s<id> });
    with @mine.sort({ (try DateTime.new(.<facts><started>).Instant) // 0 }).tail {
        return %( outcome => 'skipped', why => 'open', run => .<id>, project => %proj<id> ) if run-open(.<facts>);
    }
    # api.md §45.2: the saved account cannot be read: failed, never default.
    with projects-problem(home => self!home) { return %( outcome => 'failed', error => $_ ) }
    with self!daily-words(self!resolve-run-account(%proj, %s<pipeline>, Nil)<id>) {
        return %( outcome => 'skipped', why => 'daily-budget', error => $_ );
    }
    my %body = template => %s<pipeline>, parameters => (%s<parameters> // {}).Hash,
               skipped => (%s<skipped> // []).Array, budget => (%s<budget> // {}).Hash, conductor => 'tako';
    my ($status, $json) = answer-of(self!create-run(%proj, %body, :scheduled,
                                                    schedule => %( id => %s<id>, when => schedule-when(%s) )));
    $status == 200
        ?? %( outcome => 'fired', run => $json<id>, project => %proj<id>, seq => $json<seq> )
        !! %( outcome => 'failed', error => $json<error> // "HTTP $status" )
}

#| The status and the JSON body of a response this server built.
sub answer-of(%r --> List) {
    my ($head, $body) = %r<bytes>.decode('utf8').split("\r\n\r\n", 2);
    (+$head.lines[0].words[1], (try from-json($body)) // {})
}

#| E66's rows of api.md §45.9: one per `managed` account in ACCOUNTS
#| (`{id, name, plan, org, managed}`); `uses`: account id -> the stages on
#| it, listed in `where` (block ids, as every E66 row, §40.5) when not
#| every stage is.
sub managed-rows(@accounts, %uses --> List) is export {
    my $all = %uses.values.map(*.elems).sum;
    @accounts.grep(*<managed>).map(-> %a {
        my @on = (%uses{%a<id>} // []).list;
        %( force => 'enforced', kind => 'managed',
           text => "{%a<org> // 'The organization'}'s managed settings may apply to runs on {%a<name>} "
                 ~ "({(%a<plan> // '').tc}). Tako cannot list them.",
           where => (@on && @on.elems < $all ?? @on.sort.Array !! Any), source => "account %a<id>" )
    }).List
}

#| The accounts a run uses (api.md §45.9): id -> its stages. A stage that
#| has launched counts on its current account (`blocks`, the fold: a chat
#| on the account of its last turn); one that has not, on the frozen
#| `run-started` (`stages.<block>.account`, else `account`).
sub run-accounts(%graph, %started, :%blocks --> Hash) is export {
    my $run = (%started<account> // {})<id> // 'default';
    my %by;
    my %stages = %started<stages> ~~ Associative ?? %started<stages> !! {};
    my %ids = graph-index(%graph).grep({ .value<node><kind> eq 'stage' }).map({ .key => True });
    %ids{$_} = True for %blocks.keys.grep({ %blocks{$_}<account> ~~ Str });   # a conducted run's chat
    for %ids.keys.sort -> $id {
        my $s = %stages{$id};
        my $now = (%blocks{$id} // {})<account>;
        %by{$now ~~ Str ?? $now !! $s ~~ Associative && $s<account> ~~ Str ?? $s<account> !! $run}.push: $id;
    }
    %by{$run} //= [] unless %by;      # a run with no stage at all: its own account
    %by
}
