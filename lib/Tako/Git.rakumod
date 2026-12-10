#| The diff of a stage without commits (docs/runner.md §7, V4 verified
#| 2026-11-25): copy the index to a temporary file, `git add -A` into the
#| copy, `git write-tree`. The real index is never touched. Two such trees,
#| before and after a stage, give its diff, new files included.
unit module Tako::Git;

use NativeCall;

sub c-kill(int32, int32 --> int32) is native is symbol('kill') {*}

#| Asked once: `$*DISTRO.is-win` costs a subprocess per call on macOS.
my $WIN = $*DISTRO.is-win;

#| The absolute path of NAME in the absolute folders of PATH, or Nil. Never
#| a relative folder: the call runs in the repository, which could hold one.
#| Shared with Tako::Claude, which starts `claude` the same way.
sub on-path(Str $name, Str :$path = %*ENV<PATH> // '' --> Str) is export(:on-path) {
    my $found = $path.split($WIN ?? ';' !! ':').map(*.IO).grep(*.is-absolute)
        .map(*.add($name)).first({ .f && .x });
    $found ?? $found.absolute !! Nil
}

#| The program NAME as Tako starts it (POSIX): a bare name becomes its
#| absolute path by on-path, so a spawn never runs one planted in a relative
#| PATH folder such as `.`; a path (with a `/`) is used as given. Not in an
#| absolute folder: `/dev/null/NAME`, which can never exist, so the start
#| fails as for a missing program. Windows: unchanged.
sub tool-path(Str $name --> Str) is export(:on-path) {
    return $name if $WIN || $name.contains('/');
    on-path($name) // "/dev/null/$name"
}

#| git's absolute path, looked up once in the absolute PATH folders: never
#| a `git` in the repository (a relative PATH folder). Windows: the name.
#| Nil when there is none.
my $GIT;
sub git-bin(--> Str) is export {
    $WIN ?? 'git' !! ($GIT //= on-path('git')) // Str
}

#| The words that start git with no controlling terminal (api.md §29.2,
#| constraint check F1): a prompt then fails at once instead of hanging.
#| The spawn is the fork; perl's POSIX::setsid (macOS has no setsid
#| command), else setsid(1); exec keeps the pid, so a timeout reaches git.
#| Windows has no controlling terminal: nothing.
my $DETACH;
sub detach-words(--> List) {
    return () if $WIN;
    $DETACH //= do with on-path('perl') -> $perl {
        ($perl, '-MPOSIX', '-e',
         'POSIX::setsid(); exec { $ARGV[0] } @ARGV or do { print STDERR "cannot start $ARGV[0]: $!\n"; exit 127 }')
    } orwith on-path('setsid') -> $setsid { ($setsid,) } else { () };
    $DETACH.List
}

#| SIGTERM or SIGKILL to the process, or to its whole group when it runs
#| detached (it leads its own: hooks, ssh and their children go too).
sub stop-git(Proc::Async $proc, Signal $signal, Bool $group) {
    if $group && !$WIN && $proc.pid.status ~~ Kept {
        c-kill(-$proc.pid.result, $signal.Int);
    }
    else { try $proc.kill($signal) }
}

#| One git command in `dir`: its exit code, output and error output.
#| Every call: GIT_OPTIONAL_LOCKS=0 (git status then never rewrites the
#| index under index.lock, F3) and stdin closed. `timeout` seconds, then
#| SIGTERM, 5 s later SIGKILL (`timed-out`). `detach`: no controlling
#| terminal (detach-words). `unset`: variables removed from the
#| environment. `bin`: `out` as bytes. Output is read as utf8-c8.
#| `max-lines`: once that many lines came, git is stopped as on a timeout
#| (SIGTERM, 5 s later SIGKILL) and `limited` is True (api.md §49.5).
sub git-call(IO::Path $dir, *@args, :%env, :@unset, Real :$timeout, Bool :$detach,
             Bool :$bin, Int :$max-lines --> Hash) is export {
    my %ENV = %*ENV.Hash;
    %ENV{$_}:delete for @unset;
    %ENV = |%ENV, |%env, GIT_OPTIONAL_LOCKS => '0';
    my $git = git-bin() // return %( exit => -1, out => ($bin ?? Buf.new !! ''), timed-out => False,
        err => 'cannot start git: Failed to spawn process git: no such file or directory' );
    my @pre = $detach ?? detach-words() !! ();
    my $proc = Proc::Async.new(:w, |@pre, $git, |@args);
    my ($out, $err) = Buf.new, Buf.new;
    my ($exit, $timed-out, $failed, $limited);
    my $lines = 0;
    try {
        react {
            whenever $proc.stdout(:bin) {
                $out.append($_);
                if $max-lines.defined && !$limited {
                    $lines += .grep(10).elems;
                    if $lines >= $max-lines {
                        $limited = True;
                        stop-git($proc, SIGTERM, so @pre);
                        whenever Promise.in(5) { stop-git($proc, SIGKILL, so @pre) }
                    }
                }
            }
            whenever $proc.stderr(:bin) { $err.append($_) }
            whenever $proc.ready { $proc.close-stdin }
            whenever $proc.start(:cwd($dir), :ENV(%ENV)) {
                $exit = .signal ?? 128 + .signal !! .exitcode;
                # Timed out: a hook's child that ignored SIGTERM is still in the group.
                stop-git($proc, SIGKILL, so @pre) if $timed-out;
                done
            }
            if $timeout.defined && $timeout < Inf {
                whenever Promise.in($timeout) {
                    $timed-out = True;
                    stop-git($proc, SIGTERM, so @pre);
                    whenever Promise.in(5) { stop-git($proc, SIGKILL, so @pre); done }
                }
            }
        }
        CATCH { default { $failed = .message } }
    }
    my $text = $err.decode('utf8-c8');
    $text ~= "cannot start git: $failed" if $failed && !$exit.defined;
    %( exit => $exit // -1, out => ($bin ?? $out !! $out.decode('utf8-c8')), err => $text,
       timed-out => so $timed-out, limited => so $limited )
}

#| One git command in `dir`; its output, or it dies with git's message.
sub git(IO::Path $repo, *@args, :%env --> Str) is export {
    my %r = git-call($repo, |@args, :%env);
    die "git {@args.join(' ')}: {%r<err>.trim || 'exit ' ~ %r<exit>}" unless %r<exit> == 0;
    %r<out>
}

#| The id of a git tree holding the working tree as it is now. `exclude`
#| are paths left out (runner.md §12: a worktree's linked folders).
sub snapshot(IO::Path $repo, :@exclude --> Str) is export {
    with-temp-index($repo, -> %env { snapshot-into($repo, %env, @exclude) })
}

#| Runs `&code` with `GIT_INDEX_FILE` set to a copy of the real index
#| (removed after). The real index is never touched.
#|
#| The copy is a hard link where it can be: git reads it with the real
#| index's mtime, so an entry written in the same second as that index is
#| still "racily clean" and compared by content (a same-size edit in that
#| second is seen). Git writes an index through `<index>.lock` and a
#| rename, which replaces the link and leaves the real file as it was. A
#| plain copy (another volume) has a new mtime and can miss such an edit.
sub with-temp-index(IO::Path $repo, &code) {
    my $index = git($repo, 'rev-parse', '--git-path', 'index').trim;
    my $real  = $index.IO.is-absolute ?? $index.IO !! $repo.add($index);
    my $tmp   = $*TMPDIR.add("tako-index-{$*PID}-{(^1_000_000_000).pick}");
    ((try $real.link($tmp)) || $real.copy($tmp)) if $real.e;
    LEAVE { $tmp.unlink if $tmp.e }
    code(%( GIT_INDEX_FILE => $tmp.absolute ))
}

#| The pathspec of the whole tree but the `exclude` paths (none: empty).
sub excluding(@exclude --> List) { @exclude ?? ('--', '.', |@exclude.map({ ":(exclude)$_" })) !! () }

#| `add -A` into the temporary index of `env`, then `write-tree`.
sub snapshot-into(IO::Path $repo, %env, @exclude --> Str) {
    git($repo, 'add', '-A', |excluding(@exclude), :%env);
    # An excluded path the index already holds (a link made after a crash) stays out.
    git($repo, 'rm', '-r', '-q', '--cached', '--ignore-unmatch', '--', |@exclude, :%env) if @exclude;
    git($repo, 'write-tree', :%env).trim
}

#| Puts the working tree of `repo` back to `tree` (api.md §30.3, steps 2
#| and 3; measured in docs/notes/rerun-constraints.md #3): NOW = the
#| snapshot on a copy of the real index, then `read-tree -m -u NOW tree`
#| on that same copy. Tracked files become the tree; ignored files and
#| the `exclude` paths stay; the real index is not touched. Dies with
#| git's message (a pruned blob, a full disk). Every object of `tree` is
#| checked first (`objects-missing`). A read-tree that fails halfway is
#| undone first: the worktree goes back to NOW, so the stop after it
#| commits the old end, never a half put-back tree.
sub restore(IO::Path $repo, Str $tree, :@exclude) is export {
    with objects-missing($repo, $tree) { die $_ }
    with-temp-index($repo, -> %env {
        my $now = snapshot-into($repo, %env, @exclude);
        my %r = git-call($repo, 'read-tree', '-m', '-u', $now, $tree, :%env);
        unless %r<exit> == 0 {
            undo-read-tree($repo, %env, $now, @exclude);
            die "git read-tree: {%r<err>.trim || 'exit ' ~ %r<exit>}";
        }
    });
    Nil
}

#| Git's message when an object of `tree` is missing (a pruned blob), or
#| Nil: E54's check before `run-rewound`, and `restore`'s before it writes.
sub objects-missing(IO::Path $repo, Str $tree --> Str) is export {
    my %r = git-call($repo, 'rev-list', '--objects', '--quiet', $tree);
    %r<exit> == 0 ?? Nil !! "git rev-list: {%r<err>.trim || 'exit ' ~ %r<exit>}"
}

#| The worktree back to NOW after a failed `read-tree -m -u` (the index of
#| `env` still holds NOW): every tracked file rewritten where it differs,
#| then the files the read-tree added removed. Every file that was not
#| ignored was in NOW, so an untracked, not ignored file now is one of
#| those. Ignored files and the `exclude` paths are not touched.
sub undo-read-tree(IO::Path $repo, %env, Str $now, @exclude) {
    git($repo, 'read-tree', '--reset', '-u', $now, :%env);
    my $added = git($repo, 'ls-files', '--others', '--exclude-standard', '-z', |excluding(@exclude), :%env);
    $repo.add($_).unlink for $added.split("\0").grep(*.chars);
}

#| The diff between two snapshots and the files it touches.
sub tree-diff(IO::Path $repo, Str $before, Str $after --> Hash) is export {
    {
        diff  => git($repo, 'diff', '-M', '--no-color', $before, $after),
        files => git($repo, 'diff', '-M', '--name-only', $before, $after).lines.List,
    }
}
