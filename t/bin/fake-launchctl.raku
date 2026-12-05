#!/usr/bin/env raku
# A stand-in for launchctl in tests (api.md §44.13); TakoTest points
# TAKO_LAUNCHCTL here, so no test reaches /bin/launchctl.
#
#   TAKO_FAKE_LAUNCHCTL_LOG   a file; each call appends one JSON line:
#                             {"args": [...], "schedules": <~/.tako/schedules.json
#                             as text, or null>, "plist": <for bootstrap, whether
#                             the file named last exists>}
#   TAKO_FAKE_LAUNCHCTL_FAIL  a subcommand (bootstrap, bootout) that fails:
#                             exit 5, "Bootstrap failed: 5: Input/output error"
use JSON::Fast;

my $file = "{%*ENV<HOME>}/.tako/schedules.json".IO;
my %line = args => @*ARGS.Array, schedules => ($file.f ?? $file.slurp !! Any),
           plist => (@*ARGS && @*ARGS[0] eq 'bootstrap' ?? @*ARGS.tail.IO.e !! Any);
with %*ENV<TAKO_FAKE_LAUNCHCTL_LOG> {
    my $fh = .IO.open(:a);
    $fh.print(to-json(%line, :!pretty, :sorted-keys) ~ "\n");
    $fh.close;
}
if @*ARGS && (%*ENV<TAKO_FAKE_LAUNCHCTL_FAIL> // '') eq @*ARGS[0] {
    note "Bootstrap failed: 5: Input/output error";
    exit 5;
}
