#| Your own statuses for runs and chats (docs/api.md §42, ADR-041): the
#| personal list file `~/.tako/statuses.json` (E72, E73), the rules a
#| status and a note must meet (E71), and a run's `resume` (§42.6).
#|
#| The list file is configuration, as rules.json is: no fold reads it. A
#| `run-status` event carries its label and `end` as they were when set.
unit module Tako::Statuses;

use JSON::Fast;
use Tako::Claude;
use Tako::Accounts;

#| The list a project gets when neither it nor the file has one (§42.1).
our constant @BUILT-IN is export = (
    { id => 'in-review',     label => 'In review' },
    { id => 'merged-to-dev', label => 'Merged to dev' },
    { id => 'integration',   label => 'Integration' },
    { id => 'done',          label => 'Done' },
);

our constant MAX-STATUSES is export = 12;
our constant MAX-LABEL    is export = 30;
our constant MAX-NOTE     is export = 120;

#| `~/.tako/statuses.json`.
sub statuses-file(IO::Path :$home! --> IO::Path) is export { $home.add('.tako/statuses.json') }

sub built-in(--> Array) { @BUILT-IN.map({ .Hash }).Array }

#| Why the list `@list` (entries `{id, label}`) breaks the limits of §42.1,
#| or Nil. With `:new`, an entry may come without `id` (E73 gives it one).
sub list-problem($list, Bool :$new --> Str) is export {
    return 'statuses must be a list of {"id", "label"}, or null.' unless $list ~~ Positional;
    return "A list holds at most {MAX-STATUSES} statuses." if $list.elems > MAX-STATUSES;
    my (%labels, %ids);
    for $list.list -> $s {
        return 'Each status is {"id": "…", "label": "…"}.' unless $s ~~ Associative;
        my $label = $s<label>;
        return "A status's label is one line of 1 to {MAX-LABEL} characters."
            unless $label ~~ Str && $label.trim.chars && $label.trim.chars <= MAX-LABEL && $label !~~ / <:Cc> | \v /;
        my $key = $label.trim.fc;
        return "Two statuses are called \"{$label.trim}\"." if %labels{$key}++;
        if ($s<id>:exists) && $s<id>.defined || !$new {
            my $id = $s<id>;
            return 'A status id is 1 to 40 of a-z, 0-9 and -.' unless $id ~~ Str && $id ~~ /^ <[a..z0..9-]> ** 1..40 $/;
            return "Two statuses have the id \"$id\"." if %ids{$id}++;
        }
    }
    Nil
}

#| The file as E72 serves it (§42.5): `default` (the file's, else the
#| built-in list), `default_from` (`mine` or `built-in`), `projects` (only
#| those with a list of their own), `problem` (Nil, or what is wrong with
#| the file and ignored). A file that does not parse gives the built-in
#| list and names the file.
sub read-statuses(IO::Path :$home! --> Hash) is export {
    my $file = statuses-file(:$home);
    my %out = default => built-in(), default_from => 'built-in', projects => {}, problem => Any;
    return %out unless $file.f;
    my $j = try from-json($file.slurp);
    unless $j ~~ Associative {
        %out<problem> = "{$file.absolute} is not valid JSON; fix or delete it first.";
        return %out;
    }
    my @problems;
    with $j<default> -> $d {
        with list-problem($d) { @problems.push: "its default list is ignored: $_" }
        else { %out<default> = clean($d); %out<default_from> = 'mine' }
    }
    if $j<projects> ~~ Associative {
        for $j<projects>.sort(*.key) -> (:key($p), :value($l)) {
            with list-problem($l) { @problems.push: "the list of $p is ignored: $_" }
            else { %out<projects>{$p} = clean($l) }
        }
    }
    %out<problem> = "{$file.absolute}: {@problems.join('; ')}" if @problems;
    %out
}

sub clean($list --> Array) { $list.map({ %( id => .<id>, label => .<label>.trim ) }).Array }

#| The list in force for the project with E13 id `project` (§42.1): its
#| own, else the default, else the built-in one.
sub list-in-force(%statuses, Str $project --> Array) is export {
    (%statuses<projects>{$project} // %statuses<default> // built-in()).Array
}

#| Why the file must not be written (E73 answers 409), or Nil: a plain
#| file that is not a JSON object. Tako never overwrites what it cannot read.
sub statuses-file-broken(IO::Path :$home! --> Str) is export {
    my $file = statuses-file(:$home);
    return Nil unless $file.f;
    (try from-json($file.slurp)) ~~ Associative ?? Nil !! "{$file.absolute} is not valid JSON; fix or delete it first."
}

#| E73's write (§42.5): the list of `scope` (`default`, or `project` with
#| the E13 id `project`) replaced by `list`, or removed when `list` is
#| undefined. An entry without `id` gets `s-` and 4 hex characters, new in
#| its list. The file's other keys are kept. A temporary file, then a
#| rename. The caller holds the server lock and has checked the list.
sub write-statuses(IO::Path :$home!, Str :$scope!, Str :$project, :$list --> Nil) is export {
    with statuses-file-broken(:$home) { die $_ }
    my $file = statuses-file(:$home);
    my $old = $file.f ?? (try from-json($file.slurp)) !! Nil;
    my %j = $old ~~ Associative ?? $old.Hash !! {};
    my $new = $list.defined ?? with-ids($list) !! Nil;
    if $scope eq 'default' {
        if $new.defined { %j<default> = $new } else { %j<default>:delete }
    }
    else {
        my %p = %j<projects> ~~ Associative ?? %j<projects>.Hash !! {};
        if $new.defined { %p{$project} = $new } else { %p{$project}:delete }
        if %p { %j<projects> = %p } else { %j<projects>:delete }
    }
    $file.parent.mkdir;
    my $tmp = $file.parent.add(".{$file.basename}.{$*PID}-{(^1_000_000).pick}.tmp");
    $tmp.spurt(to-json(%j, :sorted-keys) ~ "\n");
    $tmp.rename($file);
    CATCH { default { try $tmp.unlink if $tmp && $tmp.e; .rethrow } }
}

sub with-ids($list --> Array) {
    my %taken = $list.grep({ .<id> ~~ Str }).map({ .<id> => True });
    $list.map(-> $s {
        my $id = $s<id> ~~ Str ?? $s<id> !! do {
            my $n;
            repeat { $n = 's-' ~ (^65536).pick.fmt('%04x') } while %taken{$n};
            %taken{$n} = True;
            $n
        };
        %( :$id, label => $s<label>.trim )
    }).Array
}

#| E71's note rule (§42.4): `(ok, note)`; trimmed, empty or absent is Nil;
#| else 1 to 120 characters, one line, no control character.
sub status-note($given --> List) is export {
    return (True, Nil) without $given;
    return (False, Nil) unless $given ~~ Str;
    my $note = $given.trim;
    return (True, Nil) unless $note.chars;
    return (False, Nil) if $note.chars > MAX-NOTE || $note ~~ / <:Cc> | \v /;
    (True, $note)
}

# --- "Can resume until" (§42.6) ----------------------------------------------------------

#| The folder Claude Code keeps the sessions of working tree `tree` in:
#| ~/.claude/projects/<its real path, every character but a letter or
#| digit written as `-`> (as Session.rakumod `project-dir`).
#| `config` (api.md §45.13): the config folder of the account the session
#| ran on; `~/.claude` when none is given.
sub transcript-dir(IO::Path $tree, IO::Path :$home!, IO::Path :$config --> IO::Path) is export {
    my $real = (try $tree.resolve.absolute) // $tree.absolute;
    ($config // $home.add('.claude')).add('projects').add($real.subst(/<-[a..zA..Z0..9]>/, '-', :g))
}

#| A run's `resume` (§42.6), or Nil: only for a run whose `status` is set
#| and not `end`, and that has a block with a session (`target`, from
#| State.rakumod `resume-target`). `repo` is the run's main folder;
#| `cleanup` is `cleanup-days` (read once per call by the caller).
#| One stat of the transcript; nothing is read or written. `gone` (with
#| `until` null): no transcript, or its `until` is before `today` (Claude
#| Code may delete it any time now).
sub run-resume(%state, $target, IO::Path :$repo!, IO::Path :$home!, :%cleanup = cleanup-days(:$home),
               Date :$today = Date.today --> Hash) is export {
    my $status = %state<status>;
    return Nil unless $status ~~ Associative && !$status<end> && $target ~~ Associative;
    my $h = $target<project>;
    my $k = $h // '';
    my $tree = do with (%state<worktrees> // []).first({ (.<project> // '') eq $k }) { .<path>.IO }
               else { my $p = $h.defined && %state<projects> ~~ Associative ?? %state<projects>{$h} !! Nil;
                      $p ~~ Str ?? $p.IO !! $repo };
    # api.md §45.13: a session on another account lives in that account's folder.
    my $account = $target<account> // 'default';
    my $config = $account eq 'default' ?? IO::Path !! account-config-dir($account, :$home);
    my %c = $config.defined ?? cleanup-days(:$home, :$config) !! %cleanup;
    my $file = transcript-dir($tree, :$home, |(:$config with $config)).add("{$target<session>}.jsonl");
    my $modified = try $file.modified;
    my $days = %c<days>;
    # A huge cleanupPeriodDays (1e20) would overflow DateTime: a million days is never.
    my $until = DateTime.new($_ + ($days min 1_000_000) * 86400, timezone => $*TZ).Date with $modified;
    $until = Nil if $until.defined && $until < $today;
    %( block => $target<block>, :$days, from => %c<from>,
       until => $until.defined ?? $until.Str !! Any, gone => !$until.defined )
}
