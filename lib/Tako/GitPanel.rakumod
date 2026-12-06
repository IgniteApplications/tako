#| The Changes panel of a project's main folder (api.md §29, ADR-029). Git
#| is the truth: every answer is read from git on the call, never stored,
#| never logged. Every call runs detached from the terminal with prompts
#| off (§29.2) and reads machine output only (porcelain v2, NUL-separated
#| log). Tako runs `status`, `diff`, `log`, `add`, `restore --staged`,
#| `commit`, `fetch`, `merge --ff-only`, `push`, and the reads they need;
#| nothing that rewrites history.
unit module Tako::GitPanel;

use Tako::Git;
use Tako::Worktree;
use Tako::Claude;
use Tako::Usage;
use JSON::Fast;

#| A refusal with its HTTP status and JSON body (§29.2: 409 with git's text).
class X::Tako::Git is Exception {
    has Int $.status = 409;
    has %.body;
    method message { %!body<error> }
}

sub git-refuse(Str $error, Int :$status = 409, *%more) is export {
    X::Tako::Git.new(:$status, body => %( :$error, |%more )).throw
}

#| Seconds per call (§29.2); then SIGTERM, 5 s later SIGKILL.
our %TIMEOUT = status => 10, diff => 10, stage => 30, commit => 300, fetch => 120, pull => 120, push => 120;

#| Tako's own git variables that would point the panel elsewhere, and
#| GPG_TTY, which makes gpg-agent open a terminal (§29.2).
my @UNSET = <GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GPG_TTY>;

#| The panel's git variables (§29.2). ssh gets BatchMode only when the user
#| set no ssh command of their own (GIT_SSH_COMMAND, GIT_SSH, core.sshCommand).
sub panel-env(IO::Path $dir --> Hash) is export {
    my %env = GIT_TERMINAL_PROMPT => '0', GCM_INTERACTIVE => 'never', GIT_LITERAL_PATHSPECS => '1';
    %env<GIT_SSH_COMMAND> = 'ssh -o BatchMode=yes'
        unless %*ENV<GIT_SSH_COMMAND> || %*ENV<GIT_SSH>
            || git-call($dir, 'config', '--get', 'core.sshCommand', :%env, :unset(@UNSET),
                        :timeout(%TIMEOUT<status>), :detach)<exit> == 0;
    %env
}

#| One panel git call: detached, the panel's variables, a timeout.
sub panel-git(IO::Path $dir, %env, *@args, Str :$kind = 'status', Bool :$bin --> Hash) is export {
    git-call($dir, |@args, :%env, :unset(@UNSET), :timeout(%TIMEOUT{$kind}), :detach, :$bin)
}

# --- Reading git's output (pure) --------------------------------------------------

my %INDEX = M => 'modified', T => 'typechange', A => 'added', D => 'deleted', R => 'renamed', C => 'added';
my %TREE  = M => 'modified', T => 'typechange', D => 'deleted', A => 'untracked';

sub entry(Str $xy, Str $path, Str :$from --> Hash) {
    %( :$path, index => %INDEX{$xy.substr(0, 1)} // Str, tree => %TREE{$xy.substr(1, 1)} // Str,
       :$from, conflicted => False )
}

#| `git status --porcelain=v2 --branch -z` read: `oid` (Nil on an unborn
#| branch), `branch` (Nil when detached), `detached`, `upstream`, `ahead`,
#| `behind` (Nil without `# branch.ab`), `files` as E46 rows without
#| `changing`. A rename's old path is the next NUL field.
sub parse-status(Str $out --> Hash) is export {
    my %s = oid => Str, branch => Str, detached => False, upstream => Str, ahead => Int, behind => Int;
    my @files;
    my @f = $out.split("\0");
    my $i = 0;
    while $i < @f.elems {
        my $e = @f[$i++];
        next unless $e.chars > 2;
        if $e.starts-with('# ') {
            my ($k, $v) = $e.substr(2).split(' ', 2);
            given $k {
                when 'branch.oid'      { %s<oid> = $v eq '(initial)' ?? Str !! $v }
                when 'branch.head'     { %s<detached> = $v eq '(detached)'; %s<branch> = %s<detached> ?? Str !! $v }
                when 'branch.upstream' { %s<upstream> = $v }
                when 'branch.ab'       { if $v ~~ /^ '+' (\d+) ' -' (\d+) $/ { %s<ahead> = +$0; %s<behind> = +$1 } }
            }
            next;
        }
        given $e.substr(0, 2) {
            when '1 ' { my @w = $e.split(' ', 9);  @files.push: entry(@w[1], @w[8]) }
            when '2 ' { my @w = $e.split(' ', 10); @files.push: entry(@w[1], @w[9], from => @f[$i++]) }
            when 'u ' { my @w = $e.split(' ', 11);
                        @files.push: %( path => @w[10], index => Str, tree => 'modified', from => Str, conflicted => True ) }
            when '? ' { @files.push: %( path => $e.substr(2), index => Str, tree => 'untracked', from => Str, conflicted => False ) }
        }
    }
    %s<files> = @files;
    %s
}

#| `git log -z --format=%H%x00%h%x00%an%x00%aI%x00%s` read: five fields per
#| commit, every field NUL-separated.
sub parse-log(Str $out --> List) is export {
    my @f = $out.split("\0");
    @f.pop while @f && @f.elems % 5 && @f.tail eq '';
    @f.batch(5).grep(*.elems == 5).map(-> ($commit, $short, $author, $time, $subject) {
        %( :$commit, :$short, :$author, :$time, :$subject, pushed => Bool )
    }).List
}

#| The start of the working turn in a run's events (§29.3): the time of its
#| last `block-started`, or `block-continued` with reason `answer` or `chat`.
sub turn-start(@events --> Str) is export {
    for @events.reverse -> %e {
        return %e<time> if %e<type> eq 'block-started'
            || (%e<type> eq 'block-continued' && (%e<reason> // '') eq any <answer chat>);
    }
    Str
}

#| A staged diff cut to `max` characters by dropping whole files from the
#| end (§29.9): the text and whether it was cut.
sub cut-diff(Str $diff, Int $max = 40_000 --> List) is export {
    return ($diff, False) if $diff.chars <= $max;
    my $kept = '';
    for $diff.split(/<?before ^^ 'diff --git '>/, :skip-empty) -> $file {
        last if $kept.chars + $file.chars > $max;
        $kept ~= $file;
    }
    ($kept, True)
}

#| The last `bytes` bytes of a text (§29.2: git's output, the last 64 KiB).
sub tail-bytes(Str $text, Int $bytes = 65536 --> Str) is export {
    my $b = $text.encode('utf8-c8');
    $b.elems > $bytes ?? $b.subbuf($b.elems - $bytes).decode('utf8-c8') !! $text
}

#| Whether git's output says a login needed a prompt (§29.2). Linux spells
#| macOS's "Device not configured" (ENXIO) "No such device or address".
sub login-failed(Str $output --> Bool) is export {
    so $output ~~ / 'terminal prompts disabled' | 'Device not configured' | 'No such device or address'
                  | 'Permission denied (publickey' | 'Host key verification failed'
                  | 'could not read Username' | 'could not read Password' /
}

# --- Refusals ----------------------------------------------------------------------

#| A git call that failed (non-zero exit or timeout) as §29.2's 409.
sub git-refused(Str $what, %r, Str :$remote, Str :$lead = ' Git said:', Str :$kind = 'status') is export {
    my $output = tail-bytes((%r<out> // '') ~ (%r<err> // ''));
    git-refuse('Another git process holds .git/index.lock. Wait for it, or remove the file if no git is running.')
        if !%r<timed-out> && $output ~~ / 'index.lock' .* 'File exists' /;
    my $error = %r<timed-out>
        ?? "git $what took longer than {%TIMEOUT{$kind}} s and was stopped."
        !! login-failed($output)
            ?? "git $what could not log in to {$remote // 'the remote'}. Push from a terminal once, or load your key into ssh-agent (ssh-add)."
            !! "git $what failed (exit {%r<exit>}).$lead";
    git-refuse($error, exit => %r<exit>, timed_out => so %r<timed-out>, output => $output)
}

# --- E46 ------------------------------------------------------------------------------

#| E46's git part (§29.4): branch, upstream, files, log. `turn-started`
#| (ISO time) marks the files modified at or after it as `changing`.
sub git-status(IO::Path $dir, %env, Int :$log = 10, :$turn-started --> Hash) is export {
    my %r = panel-git($dir, %env, 'status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all');
    unless %r<exit> == 0 {
        git-refuse("{$dir.Str} is not a git repository any more.") if !$dir.d || %r<err> ~~ /'not a git repository'/;
        git-refused('status', %r);
    }
    my %s = parse-status(%r<out>);
    my $unborn = !%s<oid>.defined && !%s<detached>;
    my @log;
    unless $unborn {
        my %l = panel-git($dir, %env, 'log', '-z', '--no-show-signature', "--max-count=$log",
                          '--format=%H%x00%h%x00%an%x00%aI%x00%s');
        git-refused('log', %l) unless %l<exit> == 0;
        @log = parse-log(%l<out>);
    }
    # pushed: null without an upstream git can count against.
    if %s<upstream>.defined && %s<ahead>.defined {
        my %unpushed;
        if %s<ahead> > 0 {
            my %u = panel-git($dir, %env, 'rev-list', '@{u}..HEAD', '--');
            %unpushed = %u<out>.lines.map(* => True) if %u<exit> == 0;
        }
        $_<pushed> = !%unpushed{$_<commit>} for @log;
    }
    my $since = $turn-started.defined ?? DateTime.new($turn-started).posix !! Int;
    my @files = %s<files>.map(-> %f {
        my $p = $dir.add(%f<path>);
        %( |%f, changing => so $since.defined && (%f<tree> // '') ne 'deleted' && $p.e
                                && $p.modified.Num.floor >= $since )
    });
    my $fetch = panel-git($dir, %env, 'rev-parse', '--git-path', 'FETCH_HEAD')<out>.trim.IO;
    $fetch = $dir.add($fetch) unless $fetch.is-absolute;
    %( branch => %s<branch>, head => $unborn ?? Str !! (@log.head<short> // %s<oid>.substr(0, 7)),
       detached => %s<detached>, unborn => $unborn,
       upstream => %s<upstream>, ahead => %s<ahead>, behind => %s<behind>,
       fetched_at => ($fetch.f ?? DateTime.new($fetch.modified.Num.floor, timezone => $*TZ).truncated-to('second').Str !! Str),
       busy_git => busy-git($dir),
       files => @files.head(2000).Array, truncated => @files.elems > 2000,
       log => @log.Array )
}

#| The E46 row of `path`, or a 400 (§29.1: only names E46 lists right now).
sub listed-file(%status, Str $path --> Hash) is export {
    %status<files>.first(*<path> eq $path)
        // git-refuse("$path is not among the changed files. Refresh the list.", status => 400)
}

# --- E47 ------------------------------------------------------------------------------

#| E47 (§29.5): one file's diff as bytes, staged or not; an untracked file
#| against /dev/null. 409 over 2 MiB.
sub git-file-diff(IO::Path $dir, %env, %file, Bool :$staged --> Blob) is export {
    my @plain = '--no-color', '--no-ext-diff';
    my $untracked = !$staged && (%file<tree> // '') eq 'untracked';
    my @args = $staged    ?? ('diff', '--cached', '-M', |@plain, '--', |(%file<from> // ()), %file<path>)
            !! $untracked ?? ('diff', '--no-index', |@plain, '--', '/dev/null', %file<path>)
            !!               ('diff', '-M', |@plain, '--', %file<path>);
    my %r = panel-git($dir, %env, |@args, :kind<diff>, :bin);
    git-refused('diff', %r, :kind<diff>) unless %r<exit> == 0 || ($untracked && %r<exit> == 1);
    git-refuse("The diff of {%file<path>} is larger than 2 MiB. Open it in your editor.")
        if %r<out>.elems > 2 * 1024 * 1024;
    %r<out>
}

# --- E48 to E52 ------------------------------------------------------------------------

#| Refuses E48, E49, E51, E52 in the middle of a merge or rebase, or on a
#| detached HEAD (§29.3).
sub writable(%status, Str $name) is export {
    with %status<busy_git> {
        git-refuse("$name is in the middle of a $_. Finish it in a terminal first.", busy_git => $_);
    }
    git-refuse("HEAD is detached in $name. Check out a branch in a terminal first.") if %status<detached>;
}

#| E48 (§29.6): whole files in git's real index. Staging refuses the whole
#| call when one path is `changing`; unstaging is always allowed. A rename
#| goes with its old path; a copy's source stays as it is.
sub stage-files(IO::Path $dir, %env, %status, @paths, Bool :$staged!, :%turn) is export {
    my @rows = @paths.map({ listed-file(%status, $_) });
    if $staged {
        my @changing = @rows.grep(*<changing>)».<path>;
        git-refuse("Claude is changing {@changing.join(', ')}. Tick {@changing == 1 ?? 'it' !! 'them'} when its turn ends.",
                   changing => @changing.Array, run => %turn<run>, run_project => %turn<run_project>) if @changing;
        my %r = panel-git($dir, %env, 'add', '-A', '--', |@rows».<path>, :kind<stage>);
        git-refused('add', %r, :kind<stage>) unless %r<exit> == 0;
        return;
    }
    my @back = @rows.grep(*<index>.defined).map({ slip(|(.<index> eq 'renamed' ?? .<from> !! ()), .<path>) });
    return unless @back;
    my %r = %status<unborn>
        ?? panel-git($dir, %env, 'rm', '-q', '--cached', '--ignore-unmatch', '--', |@back, :kind<stage>)
        !! panel-git($dir, %env, 'restore', '--staged', '--', |@back, :kind<stage>);
    git-refused(%status<unborn> ?? 'rm --cached' !! 'restore --staged', %r, :kind<stage>) unless %r<exit> == 0;
}

#| The hook named in a failed commit's message: the one commit hook the
#| repository has, else none ("Git said:").
sub commit-lead(IO::Path $dir, %env, Str $output --> Str) {
    return ' Git said:' if $output ~~ /'gpg failed' | 'index.lock'/;
    my %h = panel-git($dir, %env, 'rev-parse', '--git-path', 'hooks');
    return ' Git said:' unless %h<exit> == 0;
    my $hooks = %h<out>.trim.IO;
    $hooks = $dir.add($hooks) unless $hooks.is-absolute;
    my @have = <pre-commit prepare-commit-msg commit-msg>.grep({
        my $f = $hooks.add($_); $f.f && ($*DISTRO.is-win || $f.x)
    });
    @have == 1 ?? " The @have[0] hook said:" !! ' Git said:'
}

#| E49 (§29.7): what is staged, committed with `-F` (the message in a 0600
#| file in ~/.tako/tmp/git/, deleted after). Hooks and signing run.
sub commit-staged(IO::Path $dir, %env, %status, Str $message, IO::Path :$home!) is export {
    git-refuse('Nothing is staged. Tick the files to commit.') unless %status<files>.first(*<index>.defined);
    my $tmp = $home.add('.tako/tmp/git');
    $tmp.mkdir;
    my $file = $tmp.add("message-{$*PID}-{(^1_000_000_000).pick}.txt");
    LEAVE { try $file.unlink if $file.e }
    $file.open(:x).close;
    $file.chmod(0o600);
    $file.spurt($message);
    my %r = panel-git($dir, %env, 'commit', '-F', $file.absolute, :kind<commit>);
    return if %r<exit> == 0;
    git-refused('commit', %r, :kind<commit>, lead => commit-lead($dir, %env, (%r<out> // '') ~ (%r<err> // '')));
}

#| The upstream of `branch` from its config: `{remote, merge}`, or Nil.
sub upstream-of(IO::Path $dir, %env, $branch --> Hash) is export {
    return Hash without $branch;
    my %r = panel-git($dir, %env, 'config', '--get', "branch.$branch.remote");
    my %m = panel-git($dir, %env, 'config', '--get', "branch.$branch.merge");
    return Hash unless %r<exit> == 0 && %m<exit> == 0;
    %( remote => %r<out>.trim, merge => %m<out>.trim )
}

#| E50 (§29.8): the upstream's remote, or every remote without one.
sub fetch-upstream(IO::Path $dir, %env, %status) is export {
    my %up = upstream-of($dir, %env, %status<branch>) // %();
    # `--` first: a remote name from the config is never read as an option.
    my @where = %up<remote> ?? ('--', %up<remote>) !! ('--all',);
    my %r = panel-git($dir, %env, 'fetch', '--no-recurse-submodules', |@where, :kind<fetch>);
    git-refused('fetch', %r, :kind<fetch>, remote => %up<remote>) unless %r<exit> == 0;
}

#| E51 (§29.8): fetch, then fast-forward only. Diverged: 409 `diverged`.
#| Nothing behind: nothing to do.
sub pull-ff(IO::Path $dir, %env, %status) is export {
    my %up = upstream-of($dir, %env, %status<branch>)
        // git-refuse("{%status<branch>} has no upstream. Push it first, then Pull.");
    fetch-upstream($dir, %env, %status);
    my %now = git-status($dir, %env, :log(1));
    my ($ahead, $behind) = %now<ahead behind>;
    if ($ahead // 0) > 0 && ($behind // 0) > 0 {
        git-refuse("Your branch and {%now<upstream>} have both moved ($ahead ahead, $behind behind). Tako pulls "
                   ~ 'only fast-forward. Ask Claude to rebase or merge it.', :diverged);
    }
    return if $behind.defined && $behind == 0;
    my %r = panel-git($dir, %env, 'merge', '--ff-only', '@{u}', :kind<pull>);
    git-refused('pull', %r, :kind<pull>, remote => %up<remote>) unless %r<exit> == 0;
}

#| E52 (§29.8): HEAD to the upstream branch; no upstream and exactly one
#| remote: `-u` to a branch of the same name. Never forced.
sub push-upstream(IO::Path $dir, %env, %status) is export {
    my $branch = %status<branch>;
    git-refuse('Nothing to push: make a first commit.') if %status<unborn>;
    my @args;
    my $remote;
    with upstream-of($dir, %env, $branch) -> %up {
        git-refuse("Nothing to push: $branch is level with {%status<upstream>}.")
            if %status<ahead>.defined && %status<ahead> == 0;
        $remote = %up<remote>;
        my $to = %up<merge>.starts-with('refs/') ?? %up<merge> !! "refs/heads/{%up<merge>}";
        @args = 'push', '--porcelain', '--no-follow-tags', '--', $remote, "HEAD:$to";
    }
    else {
        my @remotes = panel-git($dir, %env, 'remote')<out>.lines.grep(*.chars);
        git-refuse('This repository has no remote. Add one in a terminal: git remote add origin <url>',
                   command => 'git remote add origin <url>') unless @remotes;
        my $command = "git push -u {@remotes == 1 ?? @remotes[0] !! '<remote>'} $branch";
        git-refuse("$branch has no upstream and this repository has {+@remotes} remotes. Push it once from a "
                   ~ "terminal: $command", :$command) if @remotes > 1;
        $remote = @remotes[0];
        @args = 'push', '-u', '--porcelain', '--no-follow-tags', '--', $remote, "HEAD:refs/heads/$branch";
    }
    my %r = panel-git($dir, %env, |@args, :kind<push>);
    return if %r<exit> == 0;
    if !%r<timed-out> && %r<out> ~~ /^^ '!' \t .* '[rejected]' .* ('non-fast-forward' | 'fetch first')/ {
        git-refuse("$remote refused the push: it has commits you do not have. Pull first.",
                   exit => %r<exit>, timed_out => False, output => tail-bytes(%r<out> ~ %r<err>));
    }
    git-refused('push', %r, :kind<push>, :$remote);
}

# --- E53 ------------------------------------------------------------------------------

my constant DRAFT-PROMPT = 'Write a git commit message for this staged diff. Subject at most 72 characters, '
    ~ 'imperative mood; a blank line and a short body only when the change needs it. Match the style of '
    ~ 'the recent subjects. Reply with the message only.';

#| E53's input (§29.9): the staged stat (whole), the staged diff cut to
#| 40,000 characters, the last 10 subjects. `{input, cut}`.
sub draft-input(IO::Path $dir, %env, %status --> Hash) is export {
    my %q = panel-git($dir, %env, 'diff', '--cached', '--quiet', :kind<diff>);
    git-refuse('Nothing is staged. Tick the files first.') if %q<exit> == 0;
    my %stat = panel-git($dir, %env, 'diff', '--cached', '--stat', '--no-color', :kind<diff>);
    my %diff = panel-git($dir, %env, 'diff', '--cached', '-M', '--no-color', '--no-ext-diff', :kind<diff>);
    git-refused('diff', %stat, :kind<diff>) unless %stat<exit> == 0;
    git-refused('diff', %diff, :kind<diff>) unless %diff<exit> == 0;
    my ($diff, $cut) = cut-diff(%diff<out>);
    my @subjects = %status<log>.head(10).map(*<subject>);
    %( input => "The staged files:\n{%stat<out>}\nThe staged diff:\n$diff\n"
              ~ "The recent subjects:\n{@subjects.join("\n")}\n", :$cut )
}

#| E53's call: E35's isolation (refresh-args) with the draft prompt, the
#| input on stdin, cwd ~/.tako/tmp/draft. `{message, cost, cut}`, or
#| `{error}` in plain words. The cost goes to usage.jsonl; the stream file
#| is deleted. `settings`: Tako's `--settings` for the call (api.md §40.1:
#| the `attribution` of the live `no_coauthor`); none when empty.
#| `account` (`{id, dir}`, api.md §45.2): the project's account; none is `default`.
sub draft-message(@claude, IO::Path $dir, %env, %status, IO::Path :$home!, :%settings, :%account --> Hash) is export {
    my %in = draft-input($dir, %env, %status);
    return %( error => "Claude Code not found (\"{@claude.join(' ')}\"). Install it, or start Tako with --claude." )
        unless @claude && command-found(@claude[0]);
    my $cwd = $home.add('.tako/tmp/draft');
    $cwd.mkdir;
    my $stream = $cwd.add("stream-{$*PID}-{(^1_000_000_000).pick}.jsonl");
    my @args = |refresh-args(DRAFT-PROMPT), |(('--settings', to-json(%settings, :!pretty, :sorted-keys)) if %settings);
    my %call = invoke(@claude, @args, :$cwd, :$stream, :no-progress(60), :$home,
                      input => %in<input>, :stoppable, :%account);
    try $stream.unlink;
    return %( error => %call<spawn-error> ) if %call<spawn-error>;
    my $cost = exec-totals(%call<lines>)<cost>;
    record-cost($cost, :$home, account => %account<id>);
    my $result = %call<lines>.grep({ ($_<type> // '') eq 'result' }).tail;
    my $message = $result && !$result<is_error> && $result<result> ~~ Str ?? $result<result>.trim !! '';
    unless $message {
        my $why = (%call<stderr> // '').trim.lines.head // "exit {%call<exit> // '?'}";
        return %( error => "Claude Code gave no message ($why)." );
    }
    %( :$message, :$cost, cut => %in<cut> )
}
