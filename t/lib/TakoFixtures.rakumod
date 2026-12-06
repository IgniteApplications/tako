#| Recording web/fixtures/ from the real server (api.md §7: fixtures carry
#| no real path). Used by the tests that record with TAKO_RECORD_FIXTURES=1.
unit module TakoFixtures;
use JSON::Fast;
use TakoTest;
use Test;

my $checkout  = $?FILE.IO.parent.parent.parent.resolve.Str;
my $real-home = real-home();       # TakoTest has pointed HOME at a scratch folder already
my $web       = $?FILE.IO.parent.parent.parent.add('web/fixtures');

sub fixtures-dir(--> IO::Path) is export { $web }

#| TEXT with every machine path replaced: the Tako checkout becomes
#| `<tako>`, the scratch repository `/Users/you/dev/notes` (its project id
#| `-Users-you-dev-notes`), the scratch HOME `/Users/you`, any other temp
#| path `/tmp`, the real HOME `/Users/you`, and the run id the fixture's
#| name. One pass, longest path first, and a path only where its name ends:
#| `/x/ci` is not replaced inside `/x/cihome`, and a HOME that holds the
#| checkout (`/home/runner`, `/home/runner/work/tako/tako`) leaves `<tako>`.
sub scrub(Str $text, IO::Path :$repo!, IO::Path :$home!, Str :$id!, Str :$name! --> Str) is export {
    my sub both(IO::Path $p) { ($p.resolve.Str, $p.absolute).unique }
    my sub path-id(Str $p) { $p.subst(/<-[a..zA..Z0..9]>/, '-', :g) }
    my sub swap(Str $x, @pairs, Regex $more --> Str) {     # $more: a character that continues the name
        my %to;
        %to{.key} //= .value for @pairs;                    # the first wins a tie
        my @from = %to.keys.sort(-*.chars);
        $x.subst(/ @from <!before $more> /, { %to{~$/} }, :g)
    }
    my @tmp = ($*TMPDIR.resolve.Str, $*TMPDIR.absolute).map(*.subst(/ '/' $ /, '')).unique;
    my @paths = $checkout => '<tako>',
                |both($repo).map({ $_ => '/Users/you/dev/notes' }),
                |both($home).map({ $_ => '/Users/you' }),
                |@tmp.map({ $_ => '/tmp' }),
                $real-home => '/Users/you';
    my $x = swap($text, @paths, /<[\w.-]>/);
    $x = swap($x, both($repo).map({ path-id($_) => '-Users-you-dev-notes' }), /<[a..zA..Z0..9]>/);
    $x.subst($id, $name, :g)
}

#| The machine paths a fixture file must not hold: the real HOME, the
#| checkout, the temp folder — unless that is `/tmp` (Linux), the very
#| placeholder `scrub` writes. A path counts only where its name ends, as
#| `scrub` replaces it: a checkout at `/work` is not found in `.tako/worktrees/`.
sub leaks(Str $text --> List) is export {
    ($real-home, $checkout, $*TMPDIR.resolve.Str, $*TMPDIR.absolute).map(*.subst(/ '/' $ /, '')).unique
        .grep(-> $p { $p && $p ne "/tmp" && $text ~~ / $p <!before <[\w.-]>> / }).List
}

#| Copies a run as a fixture: run.tako, events.jsonl, graph.json and
#| start.json (E2's), each through `scrub`. Writes no stream files.
sub record(IO::Path $from, IO::Path $home, Str $id, Int $to, Str $name, Str :$project-path = '' --> IO::Path) is export {
    my $dir = $web.add($name);
    $dir.mkdir;
    my &clean = -> Str $t { scrub($t, repo => $from, :$home, :$id, :$name) };
    my %run = http-request($to, 'GET', "/api{$project-path}/runs/$id")<json>;
    $dir.add('run.tako').spurt(clean($from.add(".tako/runs/$id/run.tako").slurp));
    $dir.add('events.jsonl').spurt(clean($from.add(".tako/runs/$id/events.jsonl").slurp));
    $dir.add('graph.json').spurt(clean(to-json(%run<graph>, :sorted-keys)) ~ "\n");
    $dir.add('start.json').spurt(clean(to-json(%run<start>, :sorted-keys)) ~ "\n");
    diag "recorded {$dir.relative}";
    $dir
}

#| Writes E12's messages for one execution as the fixture's
#| `blocks/<block>.<exec>.live.jsonl`: each message's `data` with its SSE
#| `id` in it, one per line, scrubbed.
sub record-live(@messages, IO::Path $from, IO::Path $home, Str $id, Str $name, Str $block, Int $exec) is export {
    my $dir = $web.add("$name/blocks");
    $dir.mkdir;
    my &clean = -> Str $t { scrub($t, repo => $from, :$home, :$id, :$name) };
    $dir.add("$block.$exec.live.jsonl").spurt(@messages.map({ clean(to-json($_, :!pretty, :sorted-keys)) ~ "\n" }).join);
}
