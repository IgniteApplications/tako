#| Claude accounts (docs/api.md §45, ADR-044): which Claude Code login runs
#| each run, chat and stage. One config folder per account; `default` is
#| Claude Code's own login and runs with `CLAUDE_CONFIG_DIR` unset. The
#| registry is `~/.tako/accounts.json` (config, not state). Tako never reads
#| a login: no keychain item, no token file, no token in the environment.
#| The home folder and the `claude` command are passed in.
unit module Tako::Accounts;

use JSON::Fast;
use Tako::Git :on-path;

sub accounts-file(IO::Path $home --> IO::Path) is export { $home.add('.tako/accounts.json') }

#| Where Tako makes an added account's config folder (api.md §45.1).
sub account-home(IO::Path $home, Str $id --> IO::Path) is export { $home.add(".tako/accounts/$id") }

#| The entry of `default` before any check.
sub default-account(--> Hash) is export {
    %( id => 'default', name => 'Default', dir => Any, email => Any, org => Any, plan => Any,
       logged_in => Any, checked => Any )
}

#| Whether ID is an account id (api.md §45.1): `a-z`, `0-9`, `-`, 1 to 24
#| characters, starting with a letter.
sub account-id-ok($id --> Bool) is export {
    so $id ~~ Str && $id ~~ /^ <[a..z]> <[a..z0..9-]> ** 0..23 $/
}

#| Why NAME cannot name an account, or Nil (E81).
sub name-problem($name --> Str) is export {
    $name ~~ Str && 1 <= $name.trim.chars <= 40 && $name !~~ / <:Cc> / ?? Nil !! 'name: 1 to 40 characters.'
}

#| The id E81 makes from NAME (api.md §45.1): lower-case, every other
#| character `-`, starting with a letter; `-2`, `-3` on a clash with TAKEN.
sub account-id-from(Str $name, @taken --> Str) is export {
    my $base = $name.lc.subst(/<-[a..z0..9]>/, '-', :g).subst(/ '-' ** 2..* /, '-', :g)
                    .subst(/^ <-[a..z]>+ /, '').subst(/ '-'+ $/, '');
    $base = 'account' unless $base.chars;
    my %taken = @taken.map(* => True);
    my &cut = -> $b, $suffix { $b.substr(0, 24 - $suffix.chars).subst(/ '-'+ $/, '') ~ $suffix };
    my $id = cut($base, '');
    my $n = 1;
    $id = cut($base, "-{++$n}") while %taken{$id};
    $id
}

#| `~/.tako/accounts.json` read and checked (api.md §45.1): `{accounts}`
#| in file order, `default` first when the file lacks it; `missing` True
#| without a file; `problem` ("<path>: <what>; fix or delete it first.")
#| for a bad file, which is then never written.
sub read-accounts(IO::Path :$home! --> Hash) is export {
    my $file = accounts-file($home);
    return %( accounts => [default-account(),], :missing ) unless $file.e;
    my &bad = -> $what { %( problem => "{$file.Str}: $what; fix or delete it first." ) };
    # A FIFO would block the slurp, and every launch with it (default's too).
    return bad('it is not a plain file') unless $file.f;
    my $j = try from-json($file.slurp);
    return bad('it is not a JSON object') unless $j ~~ Associative;
    return bad('"accounts" is not a list') unless $j<accounts> ~~ Positional;
    my (@out, %ids);
    my $null = 0;
    for $j<accounts>.list.kv -> $i, $a {
        return bad("entry {$i + 1} is not an object") unless $a ~~ Associative;
        return bad("entry {$i + 1}: \"{$a<id> // ''}\" is not an id (a-z, 0-9, -, 1 to 24, starting with a letter)")
            unless account-id-ok($a<id>);
        return bad("the id $a<id> is there twice") if %ids{$a<id>}++;
        if $a<dir>.defined {
            return bad("$a<id>: dir must be an absolute path or null")
                unless $a<dir> ~~ Str && $a<dir>.IO.is-absolute;
            return bad("$a<id>: only default has dir null") if $a<id> eq 'default';
        }
        else {
            return bad('a second account has dir null; only default has') if ++$null > 1;
            return bad("$a<id>: dir null is the default account; give it a folder") if $a<id> ne 'default';
        }
        my %e = default-account();
        %e{$_} = $a{$_} for $a.keys.grep(* ∈ <id name dir email org plan logged_in checked>);
        %e<name> = %e<id> eq 'default' ?? 'Default' !! %e<id> unless %e<name> ~~ Str && %e<name>.chars;
        @out.push: %e;
    }
    @out.unshift: $(default-account()) unless %ids<default>;
    %( accounts => @out )
}

#| Writes the registry (temp file, then rename), as schedules.json is.
#| Only E81 and E82 call it. Dies when it cannot write.
sub write-accounts(@accounts, IO::Path :$home! --> Nil) is export {
    my $file = accounts-file($home);
    $file.parent.mkdir;
    my $tmp = $file.parent.add("accounts.json.{$*PID}-{(^1_000_000_000).pick}.tmp");
    my @keep = @accounts.map({ %( .<id name dir email org plan logged_in checked>:p ).Hash });
    {
        $tmp.spurt(to-json(%( version => 1, accounts => @keep ), :sorted-keys) ~ "\n");
        $tmp.rename($file);
        CATCH { default { try $tmp.unlink; .rethrow } }
    }
    Nil
}

#| The account ID of REGISTRY (read-accounts), or Nil.
sub find-account(%registry, $id --> Hash) is export {
    return Hash unless $id ~~ Str;
    ((%registry<accounts> // []).first({ .<id> eq $id }) // Hash)
}

#| "There is no account "privat"." (a 400 everywhere, api.md §45.7).
sub no-account(Str $id --> Str) is export { "There is no account \"$id\"." }

#| Whether the organization's managed settings may apply (api.md §45.1).
sub is-managed(%a --> Bool) is export { so (%a<plan> // '') eq any <team enterprise> }

#| The folder Claude Code reads for account A: its `dir`, or `~/.claude`
#| for `default`.
sub config-dir(%a, IO::Path :$home! --> IO::Path) is export {
    %a<dir> ~~ Str ?? %a<dir>.IO !! $home.add('.claude')
}

#| The one terminal command that logs account A in (api.md §45.7), the
#| folder quoted: `CLAUDE_CONFIG_DIR='<dir>' claude auth login` (POSIX
#| shells), `$env:CLAUDE_CONFIG_DIR='<dir>'; claude auth login`
#| (PowerShell, on Windows); `claude auth login` for `default`.
sub login-command(%a, Bool :$windows = $*DISTRO.is-win --> Str) is export {
    return 'claude auth login' unless %a<dir> ~~ Str;
    $windows ?? "\$env:CLAUDE_CONFIG_DIR='{%a<dir>.subst("'", "''", :g)}'; claude auth login"
             !! "CLAUDE_CONFIG_DIR='{%a<dir>.subst("'", "'\\''", :g)}' claude auth login"
}

#| "Private is not logged in. Run in a terminal: …" (api.md §45.10).
sub login-words(%a, Bool :$windows = $*DISTRO.is-win --> Str) is export {
    "{%a<name> // %a<id>} is not logged in. Run in a terminal: {login-command(%a, :$windows)}"
}

#| Whether TEXT is Claude Code saying it has no login (api.md §45.10):
#| "Not logged in" or "Please run /login".
sub says-not-logged-in($text --> Bool) is export {
    so $text ~~ Str && $text ~~ /:i 'not logged in' | 'please run /login' /
}

#| E80's row of account A, with `managed` and `login`; `problem` when given.
sub account-row(%a, :$problem --> Hash) is export {
    %( |%a, logged_in => so(%a<logged_in>), managed => is-managed(%a), login => login-command(%a),
       |(problem => $_ with $problem) )
}

#| The environment of a Claude Code process on account A (api.md §45.3):
#| `CLAUDE_CONFIG_DIR` removed for `default` (even when BASE has it), set
#| to the folder for any other. Nothing else changes.
sub env-for(%base, %a --> Hash) is export {
    my %env = %base;
    %env<CLAUDE_CONFIG_DIR>:delete;
    %env<CLAUDE_CONFIG_DIR> = %a<dir> if %a<dir> ~~ Str;
    %env
}

#| What a launch on ID needs (api.md §45.2): `{id, dir, name}`, or
#| `{error}` when ID is not in the registry (or the registry is broken).
#| `default` never needs the file.
sub launch-account($id, IO::Path :$home! --> Hash) is export {
    my $want = $id // 'default';
    my %reg = read-accounts(:$home);
    if $want eq 'default' {
        my %d = find-account(%reg, 'default') // default-account();
        return %( id => 'default', dir => Any, name => %d<name> // 'Default' );
    }
    return %( error => %reg<problem> ) if %reg<problem>;
    my %a = find-account(%reg, $want)
        // return %( error => "The account $want is no longer set up in ~/.tako/accounts.json." );
    %( id => %a<id>, dir => %a<dir>, name => %a<name> )
}

#| The folder of account ID for readers of Claude Code's own files
#| (transcripts, settings): the registry's `dir`, `~/.claude` for
#| `default`, else the folder Tako would have made.
sub account-config-dir($id, IO::Path :$home! --> IO::Path) is export {
    my $want = $id // 'default';
    return $home.add('.claude') if $want eq 'default';
    my %a = find-account(read-accounts(:$home), $want) // return account-home($home, $want);
    config-dir(%a, :$home)
}

#| Which account a run uses (api.md §45.2, 45.15 #7): the body's choice,
#| then the pipeline's saved account, then the project's, then
#| `default`. `{id, from}`, `from` one of run, pipeline, project, default.
sub resolve-account(:$given, :$pipeline, :$project --> Hash) is export {
    return %( id => $given,    from => 'run' )      if $given.defined && $given ~~ Str && $given.chars;
    return %( id => $pipeline, from => 'pipeline' ) if $pipeline.defined && $pipeline ~~ Str && $pipeline.chars;
    return %( id => $project,  from => 'project' )  if $project.defined && $project ~~ Str && $project.chars;
    %( id => 'default', from => 'default' )
}

# --- The check: `claude auth status --json` (api.md §45.7, E82) -------------------------

#| The arguments of E82's call: $0, no model call.
sub auth-args(--> List) is export { <auth status --json>.List }

#| A reply of `claude auth status --json`: `{logged_in, email, org, plan,
#| config_dir}`, or Nil when it is no JSON object.
sub parse-auth-status($text --> Hash) is export {
    my $j = try from-json($text // '');
    return Hash unless $j ~~ Associative;
    %( logged_in => so($j<loggedIn>), email => $j<email> // Any, org => $j<orgName> // Any,
       plan => $j<subscriptionType> // Any, config_dir => $j<configDirectory> // Any )
}

#| Runs E82's call for account A in `~/.tako/tmp/usage` with A's
#| environment, ending it after TIMEOUT seconds. The reply as
#| parse-auth-status gives it, or `{error}`.
sub run-auth-status(%a, @claude, IO::Path :$home!, :%base = %*ENV, Real :$timeout = 15 --> Hash) is export {
    return %( error => 'No Claude Code command.' ) unless @claude;
    my $cwd = $home.add('.tako/tmp/usage');
    try $cwd.mkdir;
    # `return` is a list operator: `… // return %(…), |@claude[1..*]` would
    # make the arguments part of the return and drop them from @start.
    my @start = @claude.List;
    unless @claude[0].contains('/') || $*DISTRO.is-win {
        my $abs = on-path(@claude[0]) // return %( error => "Claude Code not found (\"{@claude[0]}\")." );
        @start = ($abs, |@claude[1..*]);
    }
    my %r = auth-call(@start, %a, :$cwd, :%base, :$timeout);
    # Windows: an npm install is `claude.cmd`, which a bare `claude` does not
    # start (as Tako::Claude's windows-fallback for invoke).
    if %r<spawn> && $*DISTRO.is-win && !@start[0].IO.extension {
        my %again = auth-call((@start[0] ~ '.cmd', |@start[1..*]), %a, :$cwd, :%base, :$timeout);
        %r = %again unless %again<spawn>;
    }
    %r<spawn>:delete;
    %r
}

#| One `auth status` process; `spawn` True when it could not start. A
#| failed spawn breaks the start promise and quits the output supplies:
#| both are handled here, as an unhandled quit would end Tako.
sub auth-call(@start, %a, IO::Path :$cwd!, :%base!, Real :$timeout! --> Hash) {
    my $proc = Proc::Async.new(|@start, |auth-args());
    my ($out, $err) = '', '';
    $proc.stdout.tap({ $out ~= $_ }, quit => -> $ { });
    $proc.stderr.tap({ $err ~= $_ }, quit => -> $ { });
    my $done = try $proc.start(:cwd($cwd), :ENV(env-for(%base, %a)));
    return %( :spawn, error => "Cannot start {@start[0]}: {$!.message}" ) without $done;
    await Promise.anyof($done, Promise.in($timeout));
    return %( :spawn, error => "Cannot start {@start[0]}: {$done.cause.message}" ) if $done.status ~~ Broken;
    unless $done {
        try $proc.kill(SIGKILL);
        await Promise.anyof($done, Promise.in(2));
        return %( error => "claude auth status gave no answer within $timeout s." );
    }
    parse-auth-status($out) // %( error => ($err.trim.lines.head // "exit {$done.result.exitcode}") )
}

#| Account A after the check REPLY (api.md §45.7): a failed call or
#| `loggedIn` false gives `logged_in: false` and keeps the last email,
#| org and plan; `checked` is NOW either way.
sub checked-account(%a, %reply, Str :$now = DateTime.now.truncated-to('second').Str --> Hash) is export {
    my %out = %a;
    %out<checked> = $now;
    if %reply<error> || !%reply<logged_in> {
        %out<logged_in> = False;
        return %out;
    }
    %out{$_} = %reply{$_} for <email org plan>;
    %out<logged_in> = True;
    %out
}

#| The `problem` E82 answers when Claude Code reads another folder than
#| account A's (api.md §45.7), or Nil.
sub folder-problem(%a, %reply, IO::Path :$home! --> Str) is export {
    my $said = %reply<config_dir>;
    return Nil unless $said ~~ Str && $said.chars;
    my $want = config-dir(%a, :$home);
    my &real = -> $p { (try $p.IO.resolve.absolute) // $p.IO.absolute };
    real($said) eq real($want) ?? Nil !! "Claude Code reads $said instead of {$want.Str} for this account."
}

# --- The chat switch: one transcript copied (api.md §45.8) ----------------------------

#| Copies the transcript of SESSION from config folder FROM into TO
#| (api.md §45.8 step 4): `<session>.jsonl` under `FROM/projects/*/` into
#| the same-named folder under `TO/projects/`, plus the `<session>/`
#| folder beside it. Each file goes to a temp name, then is renamed, so a
#| stale copy is replaced; the source stays. Nil, or why it failed.
sub copy-transcript(Str $session, IO::Path $from, IO::Path $to --> Str) is export {
    my $projects = $from.add('projects');
    my $file = ((try $projects.dir.grep(*.d).eager) // ()).sort(*.basename)
                   .map(*.add("$session.jsonl")).first(*.f)
        // return "no conversation $session.jsonl under {$projects.Str}";
    my $target = $to.add('projects').add($file.parent.basename);
    {
        copy-file($file, $target.add($file.basename));
        my $side = $file.parent.add($session);
        copy-folder($side, $target.add($session)) if $side.d;
        CATCH { default { return .message } }
    }
    Nil
}

sub copy-file(IO::Path $from, IO::Path $to) {
    $to.parent.mkdir;
    my $tmp = $to.parent.add(".{$to.basename}.tako-{$*PID}-{(^1_000_000_000).pick}.tmp");
    {
        $from.copy($tmp);
        $tmp.rename($to);
        CATCH { default { try $tmp.unlink; .rethrow } }
    }
}

sub copy-folder(IO::Path $from, IO::Path $to) {
    $to.mkdir;
    for $from.dir -> $f {
        if $f.d && !$f.l { copy-folder($f, $to.add($f.basename)) }
        elsif $f.f       { copy-file($f, $to.add($f.basename)) }
    }
}
