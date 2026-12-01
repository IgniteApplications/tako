#| `tako app` (api.md §36, ADR-035): a thin Tako.app and Quit Tako.app in
#| ~/Applications that start `tako serve` once and then only open the page.
#| The app meets the server only at E13 (`GET /api/projects`) and by SIGINT.
#| Every function takes the folders and the ways to speak (`tell`, `open-url`)
#| as arguments, so tests run in scratch folders against a fake server.
unit module Tako::App;
use JSON::Fast;

our constant APP-ID  = 'local.tako.app';
our constant QUIT-ID = 'local.tako.quit';
our constant LOG-MAX = 5 * 1024 * 1024;

#| The variables the launcher records from the install shell (§36.3): no others,
#| so no secrets land in the bundle.
my @recorded = <PATH LANG TAKO_CLAUDE TAKO_WEB GIT_SSH GIT_SSH_COMMAND>;

#| The two bundles under `apps` (~/Applications), with their identifiers.
sub app-bundles(IO() $apps --> List) is export {
    ( %( path => $apps.add('Tako.app'),      id => APP-ID,  name => 'Tako' ),
      %( path => $apps.add('Quit Tako.app'), id => QUIT-ID, name => 'Quit Tako' ) )
}

#| `value` quoted for /bin/sh: inside single quotes, a quote is '\''.
sub sh-quote(Str() $value --> Str) is export { "'" ~ $value.subst("'", Q['\''], :g) ~ "'" }

#| The Info.plist of a bundle. LSUIElement is what keeps the server alive.
sub info-plist(Str :$id!, Str :$name! --> Str) is export {
    qq:to/END/;
    <?xml version="1.0" encoding="UTF-8"?>
    <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
    <plist version="1.0">
    <dict>
    \t<key>CFBundleIdentifier</key>\t<string>$id\</string>
    \t<key>CFBundleName</key>\t<string>$name\</string>
    \t<key>CFBundleExecutable</key>\t<string>Tako\</string>
    \t<key>CFBundleIconFile</key>\t<string>Tako\</string>
    \t<key>CFBundlePackageType</key>\t<string>APPL\</string>
    \t<key>CFBundleInfoDictionaryVersion</key>\t<string>6.0\</string>
    \t<!-- Load-bearing (api.md §36.3, launcher-constraints.md F1): without it macOS 27
    \t     sends SIGTERM to the server when the launcher ends. Never remove. -->
    \t<key>LSUIElement</key>\t<true/>
    </dict>
    </plist>
    END
}

#| The launcher: the recorded variables (those set in `env`), then raku from
#| the checkout with `args`. raku is found through the recorded PATH, so
#| upgrading Rakudo does not break it. When tako cannot run at all (raku
#| gone, checkout moved, code that does not compile) an alert titled
#| `title` says so; once tako runs it speaks for itself and exits 0.
sub launcher-script(:%env!, IO() :$checkout!, :@args!, Str :$title = 'Tako could not start',
                    Str :$osascript = '/usr/bin/osascript' --> Str) is export {
    my @names = |@recorded.head(2), |%env.keys.grep(/^ 'LC_' <[A..Z_]>+ $/).sort, |@recorded.skip(2);
    my $alert = qq[display alert "$title" message "Run tako app install in a terminal. Log: ~/.tako/serve.log"];
    join "\n", '#!/bin/sh',
        |@names.grep({ $_ eq 'PATH' | 'LANG' || (%env{$_} // '') ne '' })
               .map({ "export $_={sh-quote(%env{$_} // '')}" }),
        "raku -I{sh-quote($checkout.add('lib'))} {sh-quote($checkout.add('bin/tako'))} "
          ~ @args.map(&sh-quote).join(' ') ~ " || {sh-quote($osascript)} -e {sh-quote($alert)}",
        ''
}

#| The CFBundleIdentifier of the bundle at `path`; Nil when it has none we can read.
sub bundle-id(IO() $path --> Str) is export {
    my $plist = (try $path.add('Contents/Info.plist').slurp) // return Nil;
    $plist ~~ / '<key>CFBundleIdentifier</key>' \s* '<string>' (<-[<]>*) '</string>' / ?? ~$0 !! Nil
}

#| The first bundle under `apps` that is there but not Tako's, as the
#| message to refuse with; Nil when both are Tako's or absent.
sub foreign-bundle(IO() $apps --> Str) is export {
    for app-bundles($apps) -> %b {
        next unless %b<path>.e;
        return "{%b<path>} is not Tako's; move it away first."
            unless (bundle-id(%b<path>) // '') eq %b<id>;
    }
    Nil
}

#| `Tako.icns` bytes made from the 1024 px `png` with sips and iconutil (§36.6).
sub make-icns(IO() $png --> Blob) is export {
    my $tmp = $*TMPDIR.add("tako-icon-{$*PID}-{(^1_000_000).pick}");
    my $set = $tmp.add('Tako.iconset');
    $set.mkdir;
    LEAVE { try rm-tree($tmp) }
    for 16, 32, 128, 256, 512 -> $size {
        for ("icon_{$size}x{$size}.png" => $size, "icon_{$size}x{$size}@2x.png" => $size * 2) -> $f {
            quiet-run('sips', '-z', ~$f.value, ~$f.value, ~$png, '--out', ~$set.add($f.key))
                or die "sips could not resize $png";
        }
    }
    quiet-run('iconutil', '-c', 'icns', '-o', ~$tmp.add('Tako.icns'), ~$set)
        or die "iconutil could not build the icon";
    $tmp.add('Tako.icns').slurp(:bin)
}

#| The executable `name` in one of the absolute folders of `path` (a PATH
#| value); Nil when none has it.
sub find-in-path(Str $name, Str $path --> IO::Path) is export {
    return ($name.IO.x ?? $name.IO !! Nil) if $name.starts-with('/');
    for $path.split(':').grep(*.starts-with('/')) -> $dir {
        my $f = $dir.IO.add($name);
        return $f if $f.x && !$f.d;
    }
    Nil
}

#| Why `tako app install` must not write anything; Nil when it may (§36.3).
sub install-problem(IO() :$apps!, IO() :$checkout!, :%env!, Str :$repo --> Str) is export {
    return "tako app needs a git checkout of Tako; run it as raku -I<checkout>/lib <checkout>/bin/tako app install"
        unless $checkout.add('.git').e && $checkout.add('bin/tako').f && $checkout.add('lib/Tako/App.rakumod').f;
    with $repo {
        return "--repo $repo: no such folder." unless .IO.d;
        return "--repo $repo is not a git repository."
            unless quiet-run('git', '-C', $repo, 'rev-parse', '--is-inside-work-tree');
    }
    return "raku is not on this PATH, so Tako.app could not start Tako. Run tako app install in a shell where raku works."
        unless find-in-path('raku', %env<PATH> // '');
    foreign-bundle($apps)
}

#| Writes both bundles into `apps` (created if missing), fresh, never copied
#| (no quarantine is carried over). Dies with `install-problem` before writing
#| anything. With `home`, records the port in `~/.tako/app.json` for `tako app
#| stop`. Returns `paths`, `updated` (Tako.app was there) and `warnings`.
sub app-install(IO() :$apps!, IO() :$checkout!, :%env!, Int :$port = 8256, Str :$repo, :$home,
                IO() :$icon = $checkout.add('docs/images/app-icon.png') --> Hash) is export {
    with install-problem(:$apps, :$checkout, :%env, :$repo) { die $_ }
    my $claude = (%env<TAKO_CLAUDE> // 'claude').words.head // 'claude';
    my @warnings = find-in-path($claude, %env<PATH> // '') ?? () !!
        "Claude Code ($claude) is not on this PATH: chats and stages can't start until Claude Code is on this PATH; "
        ~ "re-run tako app install after installing it.";
    my $updated = app-bundles($apps)[0]<path>.e;
    my $icns = make-icns($icon);
    $apps.mkdir;
    my @open = 'app', 'open', '--port', ~$port, |($repo.defined ?? ('--repo', $repo) !! ());
    my %args = (APP-ID) => @open, (QUIT-ID) => ('app', 'stop', '--notify', '--port', ~$port);
    for app-bundles($apps) -> %b {
        my $c = %b<path>.add('Contents');
        $c.add('MacOS').mkdir;
        $c.add('Resources').mkdir;
        $c.add('Info.plist').spurt(info-plist(id => %b<id>, name => %b<name>));
        my $exe = $c.add('MacOS/Tako');
        $exe.spurt(launcher-script(:%env, :$checkout, args => %args{%b<id>},
                                   title => %b<id> eq QUIT-ID ?? 'Tako could not stop' !! 'Tako could not start'));
        $exe.chmod(0o755);
        $c.add('Resources/Tako.icns').spurt($icns);
    }
    with $home {
        .IO.add('.tako').mkdir;
        .IO.add('.tako/app.json').spurt(to-json({ :$port }, :!pretty) ~ "\n");
    }
    %( paths => app-bundles($apps).map(*<path>).List, :$updated, :@warnings )
}

#| What `tako app install` prints: four lines.
sub install-summary(Int :$port!, Bool :$updated! --> Str) is export {
    join "\n", "Tako.app → http://127.0.0.1:$port ({$updated ?? 'updated' !! 'new in ~/Applications; drag it to the Dock'})",
        'Quit Tako.app (or tako app stop) stops it',
        'log: ~/.tako/serve.log',
        're-run tako app install after moving Tako or switching raku/node/claude'
}

#| Removes both bundles (only those two paths, only when Tako's). Returns
#| the paths removed.
sub app-uninstall(IO() :$apps! --> List) is export {
    with foreign-bundle($apps) { die $_ }
    my @gone = app-bundles($apps).map(*<path>).grep(*.e);
    rm-tree($_) for @gone;
    @gone.List
}

# --- open and stop ----------------------------------------------------------------

#| What answers `GET /api/projects` on 127.0.0.1:`port`: 'tako' (200 with a
#| JSON body that has `projects`), 'none' (nothing listens) or 'other'.
sub probe(Int $port, Real :$wait = 10 --> Str) is export {
    my $conn = (try await IO::Socket::Async.connect('127.0.0.1', $port)) // return 'none';
    my $got = Buf.new;
    my $closed = Promise.new;
    $conn.Supply(:bin).tap({ $got.append($_) }, done => { $closed.keep }, quit => { $closed.keep });
    try await $conn.print("GET /api/projects HTTP/1.1\r\nHost: 127.0.0.1:$port\r\n"
                        ~ "Accept: application/json\r\nConnection: close\r\n\r\n");
    await Promise.anyof($closed, Promise.in($wait));
    $conn.close;
    my ($head, $body) = $got.decode('utf8-c8').split("\r\n\r\n", 2);
    return 'other' unless ($head // '') ~~ /^ 'HTTP/1.' \d ' 200 '/ && $body.defined;
    my $json = try from-json($body);
    $json ~~ Associative && ($json<projects>:exists) ?? 'tako' !! 'other'
}

#| True while process `pid` lives.
sub alive(Int $pid --> Bool) is export { quiet-run('kill', '-0', ~$pid) }

#| The command line of process `pid`; '' when it is gone.
sub command-of(Int $pid --> Str) {
    my $p = run 'ps', '-o', 'command=', '-p', ~$pid, :out, :err;
    my $out = $p.out.slurp(:close); $p.err.slurp(:close);
    $p.exitcode == 0 ?? $out.trim !! ''
}

#| True when `pid` is a `tako serve` (any checkout, any port).
sub is-tako-serve(Int $pid --> Bool) is export { so command-of($pid) ~~ / 'tako' \S* \s+ 'serve' » / }

#| The port `tako app install` recorded in `~/.tako/app.json`; Nil when none.
sub recorded-port(IO() $home --> Int) is export {
    my $p = (try from-json($home.add('.tako/app.json').slurp))<port>;
    $p ~~ Int && 0 < $p < 65536 ?? $p !! Nil
}

#| The pid recorded in `~/.tako/serve.pid`; Nil when there is none.
sub recorded-pid(IO() $home --> Int) is export {
    my $t = (try $home.add('.tako/serve.pid').slurp) // return Nil;
    $t.trim ~~ /^ \d+ $/ ?? +$t.trim !! Nil
}

#| §36.4. Probes the port; when nothing listens starts `serve` (the command
#| as a list, ending in `serve --port PORT …`) detached in `cwd`, logs to
#| `~/.tako/serve.log`, records its pid, and waits for E13 to answer.
#| `tell(message, :log)` shows a message (an alert from the app);
#| `open-url(url)` opens the page. Returns the exit code.
sub app-open(Int :$port = 8256, IO() :$home!, IO() :$cwd = $home, :@serve!, Str :$checkout = '',
             :&tell!, :&open-url!, Real :$timeout = 30, Real :$interval = 0.25 --> Int) is export {
    CATCH { default { tell("Tako could not start: {.message}"); return 1 } }
    my $url = "http://127.0.0.1:$port/";
    given probe($port) {
        when 'tako' { open-url($url); return 0 }
        when 'other' {
            tell("Port $port is used by another program. In a terminal: tako app install --port {$port + 1}");
            return 1
        }
    }
    my $dir = $home.add('.tako');
    $dir.mkdir;
    my $log = $dir.add('serve.log');
    $log.rename($dir.add('serve.log.1')) if $log.e && $log.s > LOG-MAX;
    my $pid = start-detached(@serve, :$cwd, :$log,
        head => "--- {DateTime.now.truncated-to('second')} tako serve --port $port (pid ",
        tail => ", checkout $checkout)");
    $dir.add('serve.pid').spurt("$pid\n");
    my $until = now + $timeout;
    loop {
        if probe($port) eq 'tako' { open-url($url); return 0 }
        unless alive($pid) {
            try $dir.add('serve.pid').unlink;
            my $last = ((try $log.lines.grep(*.trim).tail) // '').trim;
            tell("Tako did not start: $last", :$log);
            return 1
        }
        if now > $until {
            tell("Tako did not answer in $timeout s. See {$log}.", :$log);
            return 1
        }
        sleep $interval;
    }
}

#| Starts `cmd` in `cwd`, detached (nohup, stdin from /dev/null), output
#| appended to `log` after one line `head`<pid>`tail`. Returns the pid.
sub start-detached(@cmd, IO() :$cwd!, IO() :$log!, Str :$head!, Str :$tail! --> Int) {
    my $script = q:to/END/;
        log=$1; shift
        nohup /bin/sh -c 'printf "%s%s%s\n" "$1" "$$" "$2"; shift 2; exec "$@"' sh "$@" </dev/null >>"$log" 2>&1 &
        echo $!
        END
    my $p = run '/bin/sh', '-c', $script, 'sh', ~$log, $head, $tail, |@cmd, :cwd($cwd), :out, :err;
    my $out = $p.out.slurp(:close); $p.err.slurp(:close);
    die "Could not start tako serve" unless $p.exitcode == 0 && $out.trim ~~ /^ \d+ $/;
    +$out.trim
}

#| §36.5. Stops the `tako serve` recorded in `~/.tako/serve.pid` with SIGINT
#| and waits up to `wait` seconds. Returns the exit code.
sub app-stop(IO() :$home!, Int :$port = 8256, :&tell!, Real :$wait = 10 --> Int) is export {
    my $file = $home.add('.tako/serve.pid');
    my $pid = recorded-pid($home);
    if $pid.defined && alive($pid) && is-tako-serve($pid) {
        run 'kill', '-INT', ~$pid;
        my $until = now + $wait;
        sleep 0.1 while alive($pid) && now < $until;
        if alive($pid) { tell("Tako is still stopping (pid $pid)."); return 1 }
        try $file.unlink;
        tell("Tako stopped.");
        return 0
    }
    try $file.unlink if $file.e;
    tell("No Tako started by the app is running."
         ~ (probe($port, wait => 2) eq 'tako' ?? " A Tako on port $port runs in a terminal: stop it there (Ctrl+C)." !! ''));
    0
}

# --- macOS ways to speak ------------------------------------------------------------

#| An alert (§36.4, #4); with `log`, a "Show log" button opens it.
sub mac-alert(Str $message, :$log) is export {
    my @buttons = $log ?? ('"Show log"', '"OK"') !! ('"OK"',);
    my $p = run 'osascript', '-e', 'on run argv',
        '-e', "display alert \"Tako\" message (item 1 of argv) as critical buttons \{{@buttons.join(', ')}\} default button \"OK\"",
        '-e', 'end run', $message, :out, :err;
    my $answer = $p.out.slurp(:close); $p.err.slurp(:close);
    quiet-run('open', ~$log) if $log && $answer.contains('Show log');
}

#| A notification titled "Tako" (Quit Tako.app).
sub mac-notify(Str $message) is export {
    quiet-run('osascript', '-e', 'on run argv', '-e',
              'display notification (item 1 of argv) with title "Tako"', '-e', 'end run', $message);
}

# --- helpers ----------------------------------------------------------------------

sub quiet-run(*@cmd --> Bool) {
    my $p = run |@cmd, :out, :err;
    $p.out.slurp(:close); $p.err.slurp(:close);
    $p.exitcode == 0
}

#| Removes `path` and everything under it, without following symlinks.
sub rm-tree(IO() $path) {
    if $path.d && !$path.l { rm-tree($_) for $path.dir; $path.rmdir }
    else { $path.unlink }
}
