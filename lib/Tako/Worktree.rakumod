#| The git side of a run's worktree (docs/runner.md §12, ADR-012): the base
#| commit, the worktree and its setup, the end commit, the merge check, the
#| merge and the clean-up. Each sub does one git step and writes no event;
#| the Runner writes the event first, then calls the step.
unit module Tako::Worktree;

use JSON::Fast;
use Tako::Git;
use Tako::Git :on-path;

#| Where a new run's worktree goes: `~/.tako/worktrees/<project-id>/<run-id>`,
#| outside the main folder, so IDE search, tsc and jest do not scan it.
#| A run made before kept its `.tako/worktrees/<id>`: the path is always
#| read from `worktree-created`, never computed again.
sub worktree-path(IO::Path $project, Str $id, IO::Path :$home! --> IO::Path) is export {
    worktrees-home($project, :$home).add($id)
}

#| `~/.tako/worktrees/<project-id>`: the project's worktrees outside it.
sub worktrees-home(IO::Path $project, IO::Path :$home! --> IO::Path) is export {
    $home.add('.tako/worktrees').add(path-id($project))
}

#| A real path with every character that is not a letter or digit written
#| as `-`, as Claude Code names its project folders (and E13 its ids).
sub path-id(IO::Path $path --> Str) is export {
    ((try $path.resolve.absolute) // $path.absolute).subst(/<-[a..zA..Z0..9]>/, '-', :g)
}

#| The worktree folders of the project: in `~/.tako/worktrees/<project-id>/`
#| and, from runs made before, in `.tako/worktrees/`.
sub worktree-folders(IO::Path $project, IO::Path :$home! --> List) {
    (worktrees-home($project, :$home), $project.add('.tako/worktrees'))
        .grep(*.d).map({ |((try .dir.grep(*.d).eager) // ()) }).List
}

sub worktree-branch(Str $id --> Str) is export { "tako/$id" }

#| A pipeline that is one interactive stage and nothing else ("Just
#| Claude", `solo`) works in the main tree; every other one in a worktree
#| (api.md §11.1). A pipeline with no blocks changes nothing: no worktree.
sub wants-worktree(%graph --> Bool) is export {
    my @blocks = (%graph<blocks> // []).list;
    return False unless @blocks;
    !(@blocks == 1 && @blocks[0]<kind> eq 'stage' && @blocks[0]<interactive>)
}

#| The number of the project's worktree folders (E13).
sub worktree-count(IO::Path $project, IO::Path :$home! --> Int) is export {
    worktree-folders($project, :$home).elems
}

#| E13 `orphans` (runner.md §12, "Orphans"): the project's worktree folders
#| (`~/.tako/worktrees/<project-id>/`, and `.tako/worktrees/` of runs made
#| before) and the `tako/*` branches whose run folder is gone, and the
#| `refs/tako/<id>/` pins (api.md §30.3) of such runs that still have one
#| of those. Only listed, never removed. A project Tako never ran in (no
#| `.tako/`) has none, without a git call.
sub orphans(IO::Path $project, IO::Path :$home! --> Hash) is export {
    my %out = orphan-scan($project, :$home);
    %out<leftover>:delete;
    %out
}

#| api.md §30.3 "Leftover pins": the ids of runs whose folder is gone and
#| that have pins but neither a worktree folder nor a `tako/<id>` branch
#| left. The server removes them at start.
sub leftover-pins(IO::Path $project, IO::Path :$home! --> List) is export {
    orphan-scan($project, :$home)<leftover>.List
}

#| `orphans` plus `leftover` (the ids of `leftover-pins`).
sub orphan-scan(IO::Path $project, IO::Path :$home! --> Hash) {
    my %out = count => 0, folders => [], branches => [], pins => [], leftover => [];
    return %out unless $project.add('.tako').d || worktrees-home($project, :$home).d;
    my &gone = -> $id { !$project.add(".tako/runs/$id").d };
    my $h = $home.absolute;
    my @folders = worktree-folders($project, :$home).grep({ gone(.basename) });
    %out<folders> = @folders
        .map({ .absolute.starts-with($project.absolute) ?? .relative($project)
               !! .absolute.starts-with($h) ?? '~' ~ .absolute.substr($h.chars) !! .absolute })
        .sort.Array;
    my %r = git-call($project, 'for-each-ref', '--format=%(refname)', 'refs/heads/tako/');
    %out<branches> = (%r<exit> == 0 ?? %r<out>.lines !! ())
        .map(*.substr('refs/heads/'.chars)).grep({ gone(.substr(5)) }).sort.Array;
    my $left = set(|@folders.map(*.basename), |%out<branches>.map(*.substr(5)));
    my %p = git-call($project, 'for-each-ref', '--format=%(refname)', 'refs/tako/');
    my @pinned = (%p<exit> == 0 ?? %p<out>.lines !! ()).map({ my @p = .split('/'); @p > 3 ?? @p[2] !! Empty }).unique.grep(&gone);
    %out<pins>     = @pinned.grep({ $_ ∈ $left }).sort.map({ "refs/tako/$_/" }).Array;
    %out<leftover> = @pinned.grep({ $_ ∉ $left }).sort.Array;
    %out<count> = %out<folders> + %out<branches> + %out<pins>;
    %out
}

#| E20 `busy_git`: the git operation the user's main tree is in the middle of
#| (`merge`, `rebase`, `cherry-pick`, `revert`, `bisect`), or Nil. A merge
#| into it now would mix with that operation.
sub busy-git(IO::Path $project --> Str) is export {
    my @marks = merge => 'MERGE_HEAD', rebase => 'rebase-merge', rebase => 'rebase-apply',
                cherry-pick => 'CHERRY_PICK_HEAD', revert => 'REVERT_HEAD', bisect => 'BISECT_LOG';
    my %r = git-call($project, 'rev-parse', |@marks.map({ |('--git-path', .value) }));
    return Nil unless %r<exit> == 0;
    my @paths = %r<out>.lines;
    for @marks.kv -> $i, $mark {
        my $path = @paths[$i].IO;
        return $mark.key if ($path.is-absolute ?? $path !! $project.add($path)).e;
    }
    Nil
}

# --- Making it -----------------------------------------------------------------------

#| `base`: the snapshot tree of the main tree (uncommitted and untracked
#| work included) as a commit on HEAD, and `head` (Nil on an unborn
#| branch). Objects only: the tree, index and stash are not touched.
sub make-base(IO::Path $project, Str $id --> Hash) is export {
    my %h = git-call($project, 'rev-parse', '--verify', '-q', 'HEAD^{commit}');
    my $head = %h<exit> == 0 ?? %h<out>.trim !! Str;
    my $tree = snapshot($project);
    my $base = git($project, 'commit-tree', $tree, |($head ?? ('-p', $head) !! ()),
                   '-m', "Tako base for $id").trim;
    %( :$base, :$head )
}

#| What the base lacks, planned from the main tree (runner.md §12 "Setup"):
#| `[{path, how}]`, top-level paths only, `how` one of copy, clone, link.
#| `wt-parent` is where the worktree goes: a `node_modules` on another
#| volume cannot be cloned there (`cp -c` clones within one volume), so it
#| is left out and said so in `notes`; a stage installs it if it needs it.
sub plan-setup(IO::Path $main, Bool :$windows = $*DISTRO.is-win, IO::Path :$wt-parent, :@notes,
               :&device = &device-of --> List) is export {
    my (@plan, %seen);
    my sub add(Str $path, Str $how) { @plan.push: %( :$path, :$how ) unless %seen{$path}++ }
    my @links = symlink-dirs($main);
    my %link = @links.map(* => True);
    # Claude Code's project files: only when some of it is ignored (else the base has it).
    for <.claude .mcp.json CLAUDE.local.md> -> $p {
        next unless $main.add($p).e;
        my @ignored = ignored-entries($main, $p).grep({ !claude-skipped($_) });
        add($p, 'copy') if @ignored;
    }
    # Every ignored path the main tree's `.worktreeinclude` names.
    my $include = $main.add('.worktreeinclude');
    if $include.f {
        my %r = git-call($main, 'ls-files', '-z', '--others', '--ignored', '--directory',
                         "--exclude-from={$include.absolute}");
        my @named = %r<exit> == 0 ?? %r<out>.split("\0").grep(*.chars).map(*.subst(/'/' $/, '')).List !! ();
        # Never Tako's own folder (it holds the worktrees: a copy would copy into itself)
        # nor Claude Code's worktrees.
        add($_, 'copy') for checked-ignored($main, @named)
            .grep({ !%link{$_} && !%seen{$_} && !claude-skipped($_) && $_ ne '.tako' && !.starts-with('.tako/') });
    }
    # Each node_modules next to a tracked package.json: cloned (not on Windows).
    my %r = git-call($main, 'ls-files', '-z', '--', 'package.json', ':(glob)**/package.json');
    if %r<exit> == 0 {
        for %r<out>.split("\0").grep(*.chars).map({ .IO.parent.Str }).unique.sort -> $dir {
            next if $dir.contains('node_modules');
            my $nm = $dir eq '.' ?? 'node_modules' !! "$dir/node_modules";
            next unless $main.add($nm).d && !$main.add($nm).l;
            next if %link{$nm} || $windows;
            next unless ignored-entries($main, $nm);
            my ($from, $to) = $wt-parent.defined ?? (device($main.add($nm)), device($wt-parent)) !! (Nil, Nil);
            if $from.defined && $to.defined && $from != $to {
                @notes.push: "$nm not cloned: other volume";
                next;
            }
            add($nm, 'clone');
        }
    }
    # The folders the user named in worktree.symlinkDirectories: linked.
    add($_, 'link') for @links.grep({ $main.add($_).d });
    @plan.List
}

#| The device (volume) a path is on, from its nearest existing folder; Nil
#| when `stat` cannot tell.
sub device-of(IO::Path $path) {
    my $p = $path;
    $p = $p.parent until $p.e || $p.parent eq $p;
    my @how = $*DISTRO.name eq 'macos' | 'freebsd' | 'openbsd' | 'netbsd' ?? <-f %d> !! <-c %d>;
    my $r = (try run tool-path('stat'), |@how, $p.absolute, :out, :err) // return Nil;
    my $out = $r.out.slurp(:close).trim;
    $r.err.slurp(:close);
    $r.exitcode == 0 && $out ~~ /^ \d+ $/ ?? +$out !! Nil
}

#| `.claude/worktrees/` and `.claude/settings.local.json` are never copied:
#| Claude Code reads settings.local.json from the main tree anyway.
sub claude-skipped(Str $path --> Bool) {
    so $path ~~ /^ '.claude/' [ 'worktrees' [ '/' | $ ] | 'settings.local.json' $ ] /
}

#| The ignored, untracked entries under `path` (folders collapsed).
sub ignored-entries(IO::Path $main, Str $path --> List) {
    my %r = git-call($main, 'ls-files', '-z', '--others', '--ignored', '--exclude-standard',
                     '--directory', '--', $path);
    %r<exit> == 0 ?? %r<out>.split("\0").grep(*.chars).List !! ()
}

#| Those of `paths` git ignores in the main tree.
sub checked-ignored(IO::Path $main, @paths --> List) {
    return () unless @paths;
    my %r = git-call($main, 'check-ignore', '--', |@paths);
    %r<exit> == 0 ?? %r<out>.lines.map(*.subst(/'/' $/, '')).List !! ()
}

#| `worktree.symlinkDirectories` of the main tree's `.claude/settings.json`
#| and `settings.local.json`: relative paths only.
sub symlink-dirs(IO::Path $main --> List) {
    my @out;
    for <settings.json settings.local.json> -> $f {
        my $j = try from-json($main.add(".claude/$f").slurp);
        next unless $j ~~ Associative && $j<worktree> ~~ Associative;
        my $dirs = $j<worktree><symlinkDirectories>;
        next unless $dirs ~~ Positional;
        @out.append: $dirs.grep(Str).map(*.subst(/'/'+ $/, ''))
                          .grep({ .chars && !.IO.is-absolute && !.split(/<[\/\\]>/).first(* eq '..') });
    }
    @out.unique.List
}

#| The paths of `setup` that are links: every snapshot of the worktree
#| leaves them out (a link may not be ignored).
sub linked-paths(@setup --> List) is export {
    @setup.grep({ (.<how> // '') eq 'link' }).map(*<path>).List
}

#| Makes the worktree at `path` (from `worktree-created`) when its folder is
#| missing: from the branch when it exists (and holds `base`), else a new
#| branch on `base`. Nil, or the reason it could not.
sub add-worktree(IO::Path $project, IO::Path $path, Str $branch, Str $base --> Str) is export {
    return Nil if $path.d;
    git-call($project, 'worktree', 'prune');
    $path.parent.mkdir;
    my %r;
    if git-call($project, 'rev-parse', '--verify', '-q', "refs/heads/$branch").<exit> == 0 {
        return "The branch $branch exists but does not hold this run's base $base."
            unless git-call($project, 'merge-base', '--is-ancestor', $base, "refs/heads/$branch").<exit> == 0;
        %r = git-call($project, 'worktree', 'add', '-q', $path.absolute, $branch);
    }
    else {
        %r = git-call($project, 'worktree', 'add', '-q', '-b', $branch, $path.absolute, $base);
    }
    %r<exit> == 0 ?? Nil !! "git worktree add: {%r<err>.trim || 'exit ' ~ %r<exit>}"
}

#| The setup of runner.md §12: each item only when it is absent from the
#| worktree. Nil, or the reason it could not.
sub run-setup(IO::Path $main, IO::Path $wt, @setup, Bool :$mac = $*DISTRO.name eq 'macos' --> Str) is export {
    for @setup -> %item {
        my $from = $main.add(%item<path>);
        my $to   = $wt.add(%item<path>);
        next unless $from.e;
        given %item<how> {
            when 'copy' {
                my $why = copy-absent($from, $to, :$main, :$wt, top => %item<path> eq '.claude');
                return "Cannot copy %item<path> into the worktree: $why" if $why;
            }
            when 'clone' {
                next if $to.e || $to.l;
                $to.parent.mkdir;
                my @tries = $mac ?? (<cp -cR>, <cp -R>) !! (<cp -R --reflink=auto>, <cp -R>);
                my $err = '';
                for @tries -> @cp {
                    my $p = run tool-path(@cp[0]), |@cp[1 .. *], $from.absolute, $to.absolute, :out, :err;
                    $p.out.slurp(:close);
                    $err = $p.err.slurp(:close).trim;
                    last if $p.exitcode == 0;
                    remove-tree($to) if $to.e || $to.l;
                    $err ||= "exit {$p.exitcode}";
                }
                return "Cannot clone %item<path> into the worktree: $err" unless $to.e;
            }
            when 'link' {
                next if $to.e || $to.l;
                $to.parent.mkdir;
                return "Cannot link %item<path> into the worktree: {$!.message}"
                    unless try { $from.absolute.IO.symlink($to); True };
            }
        }
    }
    Nil
}

#| Copies every file under `from` that `to` lacks. `top` skips
#| `.claude/worktrees/` and `.claude/settings.local.json`. A symlink is
#| never followed (a link to a parent would copy without end): it becomes
#| a link to the same place, or, when that is inside the main tree, to the
#| same place in the worktree, so no write through it reaches the user's
#| tree. '' or the reason.
sub copy-absent(IO::Path $from, IO::Path $to, IO::Path :$main!, IO::Path :$wt!, Bool :$top --> Str) {
    if $from.l {
        return '' if $to.e || $to.l;
        my $target = $from.resolve;
        my $root = $main.resolve;
        $target = $wt.add($target.relative($root))
            if $target eq $root || $target.absolute.starts-with($root.absolute ~ $*SPEC.dir-sep);
        return (try { $target.absolute.IO.symlink($to); '' }) // $!.message;
    }
    if $from.d {
        $to.mkdir unless $to.d;
        for $from.dir -> $f {
            next if $top && $f.basename eq any <worktrees settings.local.json>;
            my $why = copy-absent($f, $to.add($f.basename), :$main, :$wt);
            return $why if $why;
        }
        return '';
    }
    return '' if $to.e || $to.l;
    (try { $from.copy($to); '' }) // $!.message
}

sub remove-tree(IO::Path $p) {
    if $p.d && !$p.l { remove-tree($_) for $p.dir; $p.rmdir } else { $p.unlink }
}

# --- The end -------------------------------------------------------------------------

#| Steps 1 and 2 of "The end": the end commit on `base` (the worktree's
#| snapshot; the branch's tree when the folder is gone), its diff and its
#| files (renames as two names). Objects only.
sub end-commit(IO::Path $project, IO::Path $wt, Str $branch, Str $base, Str $message,
               :@exclude --> Hash) is export {
    my $tree = $wt.d
        ?? snapshot($wt, :@exclude)
        !! git($project, 'rev-parse',
               (git-call($project, 'rev-parse', '--verify', '-q', "refs/heads/$branch").<exit> == 0
                   ?? "refs/heads/$branch" !! $base) ~ '^{tree}').trim;
    my $commit = git($project, 'commit-tree', $tree, '-p', $base, '-m', $message).trim;
    %( :$commit,
       diff  => git($project, 'diff', '-M', '--no-color', $base, $commit),
       files => git($project, 'diff', '--name-only', '--no-renames', '-z', $base, $commit)
                    .split("\0").grep(*.chars).List )
}

#| Step 4: the branch to `commit`, and the worktree's index after it, so
#| `git status` there is clean.
sub move-branch(IO::Path $project, Str $branch, Str $commit, IO::Path $wt) is export {
    git($project, 'update-ref', "refs/heads/$branch", $commit);
    git($wt, 'reset', '-q') if $wt.d;
}

# --- Pinned snapshot trees (api.md §30.3, 30.6 #3) -------------------------------------

#| The ref that pins the tree of a stage's `block-started` in run `id`:
#| `refs/tako/<id>/<block>.<exec>`, the `/` of a `use` as `--` (as in file
#| names). A ref survives `git gc`; a tree no ref names is pruned.
sub pin-ref(Str $id, Str $block, $exec --> Str) is export {
    "refs/tako/$id/{$block.subst('/', '--', :g)}.$exec"
}

#| Pins `tree` under pin-ref. Nil, or git's message.
sub pin-tree(IO::Path $project, Str $id, Str $block, $exec, Str $tree --> Str) is export {
    my %r = git-call($project, 'update-ref', pin-ref($id, $block, $exec), $tree);
    %r<exit> == 0 ?? Nil !! "git update-ref: {%r<err>.trim || 'exit ' ~ %r<exit>}"
}

#| Deletes every ref under `refs/tako/<id>/` (the clean-up of E21 and
#| E22). Nil, or git's message.
sub unpin-run(IO::Path $project, Str $id --> Str) is export {
    my %r = git-call($project, 'for-each-ref', '--format=%(refname)', "refs/tako/$id/");
    return "git for-each-ref: {%r<err>.trim}" unless %r<exit> == 0;
    for %r<out>.lines.grep(*.chars) -> $ref {
        my %d = git-call($project, 'update-ref', '-d', $ref);
        return "git update-ref -d $ref: {%d<err>.trim || 'exit ' ~ %d<exit>}" unless %d<exit> == 0;
    }
    Nil
}

#| The commit the branch points at, or Nil.
sub branch-at(IO::Path $project, Str $branch --> Str) is export {
    my %r = git-call($project, 'rev-parse', '--verify', '-q', "refs/heads/$branch");
    %r<exit> == 0 ?? %r<out>.trim !! Str
}

# --- Merge and clean-up ----------------------------------------------------------------

#| E20 from git (api.md §11.4), never stored: `into` (the branch checked
#| out in the main tree, Nil on a detached or unborn HEAD), `busy_git`, `head`,
#| `conflicts`, `dirty` (files of `files` modified, staged or untracked in
#| the main tree), `applied`, and `tree` (the merged tree, when clean).
sub merge-check(IO::Path $project, Str $base, Str $end, @files --> Hash) is export {
    my %out = into => Str, head => Str, conflicts => [], dirty => [], applied => False, tree => Str,
              busy_git => busy-git($project);
    my %sym = git-call($project, 'symbolic-ref', '-q', '--short', 'HEAD');
    my %h = git-call($project, 'rev-parse', '--verify', '-q', 'HEAD^{commit}');
    return %out unless %sym<exit> == 0 && %h<exit> == 0;
    %out<into> = %sym<out>.trim;
    %out<head> = %h<out>.trim;
    my %m = git-call($project, 'merge-tree', '--write-tree', '--name-only', '-z',
                     "--merge-base=$base", %out<head>, $end);
    die "git merge-tree: {%m<err>.trim || 'exit ' ~ %m<exit>}" unless %m<exit> == 0 | 1;
    # -z: the tree, NUL, the conflicted names each NUL-ended, an empty entry, messages.
    my @parts = %m<out>.split("\0");
    if %m<exit> == 1 {
        my @names;
        for @parts[1..*] { last unless .chars; @names.push: $_ }
        %out<conflicts> = @names.unique.Array;
    }
    else {
        %out<tree> = @parts[0].trim;
        %out<applied> = %out<tree> eq git($project, 'rev-parse', 'HEAD^{tree}').trim;
    }
    %out<dirty> = dirty-files($project, @files).Array;
    %out
}

#| Those of `files` that are modified, staged or untracked in the main tree.
sub dirty-files(IO::Path $project, @files --> List) {
    return () unless @files;
    my %r = git-call($project, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames');
    die "git status: {%r<err>.trim}" unless %r<exit> == 0;
    my %changed = %r<out>.split("\0").grep(*.chars > 3).map({ .substr(3) => True });
    @files.grep({ %changed{$_} }).List
}

#| Step 2 of the merge: the merged tree as one commit on HEAD. Objects only;
#| the author is the user's git config.
sub merge-commit(IO::Path $project, Str $tree, Str $head, Str $message --> Str) is export {
    git($project, 'commit-tree', $tree, '-p', $head, '-m', $message).trim
}

#| Step 4: `git merge --ff-only` in the main tree. Nil, or git's message.
sub ff-merge(IO::Path $project, Str $commit --> Str) is export {
    my %r = git-call($project, 'merge', '--ff-only', '-q', $commit);
    %r<exit> == 0 ?? Nil !! ((%r<err> ~ %r<out>).trim || "git merge exit {%r<exit>}")
}

#| Whether `commit` is in `branch` (recovery of a merge).
sub contains-commit(IO::Path $project, Str $commit, Str $branch --> Bool) is export {
    git-call($project, 'merge-base', '--is-ancestor', $commit, "refs/heads/$branch").<exit> == 0
}

#| What `git status` shows in the worktree beyond its branch: hand edits
#| (modified, staged, untracked), its linked folders left out. Empty when
#| the folder is gone.
sub worktree-changes(IO::Path $wt, :@links --> List) is export {
    return () unless $wt.d;
    my %r = git-call($wt, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames',
                     '--', '.', |@links.map({ ":(exclude)$_" }));
    die "git status in {$wt}: {%r<err>.trim}" unless %r<exit> == 0;
    %r<out>.split("\0").grep(*.chars > 3).map(*.substr(3)).List
}

#| Step 5: the worktree at `path` removed, the branch deleted. Nil, or
#| git's message. Without `force`, git refuses a worktree with changes
#| (nothing is lost); its links are unlinked first, never followed.
sub remove-worktree(IO::Path $project, IO::Path $path, Str $branch, :@links, Bool :$force --> Str) is export {
    if $path.d {
        for @links -> $l { my $p = $path.add($l); $p.unlink if $p.l }
        my %r = git-call($project, 'worktree', 'remove', |('--force' if $force), $path.absolute);
        return "git worktree remove: {%r<err>.trim || 'exit ' ~ %r<exit>}" unless %r<exit> == 0;
    }
    git-call($project, 'worktree', 'prune');
    if branch-at($project, $branch) {
        my %r = git-call($project, 'branch', '-D', '-q', $branch);
        return "git branch -D: {%r<err>.trim || 'exit ' ~ %r<exit>}" unless %r<exit> == 0;
    }
    Nil
}
