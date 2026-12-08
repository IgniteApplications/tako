#!/usr/bin/env raku
# A stand-in for `open -g <url>` in tests (api.md §47.4); TakoTest points
# TAKO_NOTIFY here, so no test opens a real page.
#
#   TAKO_FAKE_NOTIFY_LOG   a file; each call appends one JSON line: {"args": [...]}
#   TAKO_FAKE_NOTIFY_FAIL  any value: the call fails, exit 1, "No browser to open it"
use JSON::Fast;

with %*ENV<TAKO_FAKE_NOTIFY_LOG> {
    my $fh = .IO.open(:a);
    $fh.print(to-json(%( args => @*ARGS.Array ), :!pretty) ~ "\n");
    $fh.close;
}
if %*ENV<TAKO_FAKE_NOTIFY_FAIL> {
    note "No browser to open it";
    exit 1;
}
