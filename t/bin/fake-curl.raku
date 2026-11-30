#!/usr/bin/env raku
# A stand-in for `curl` in tests (t/44-linear.rakutest, t/46-jira.rakutest):
# never a network call.
#
#   TAKO_FAKE_CURL      a JSON file: {"viewer": ANSWER, "issue": ANSWER,
#                       "myself": ANSWER, "jira": ANSWER}; the answer for the
#                       Linear query the config's body holds, or for the Jira
#                       path its url names (/rest/api/3/myself, /rest/api/3/issue/…)
#   TAKO_FAKE_CURL_LOG  a file; each call appends {"args", "stdin", "env"}:
#                       its argument list, the config read from stdin, and
#                       the names and values of its environment
#
# An ANSWER has `body` (any JSON, written as it is), `code` (the HTTP
# status, default 200), `exit` (default 0; 28 is curl's timeout). Like
# `--write-out "\n%{http_code}"`, the status follows the body on its own line.
use JSON::Fast;

my $stdin = $*IN.slurp;
%*ENV<TAKO_FAKE_CURL_LOG>.IO.spurt(to-json({ args => @*ARGS.Array, :$stdin, env => %*ENV.Hash }, :!pretty) ~ "\n", :append);
my %answers = from-json(%*ENV<TAKO_FAKE_CURL>.IO.slurp);
my $which = $stdin.contains('/rest/api/3/myself') ?? 'myself'
          !! $stdin.contains('/rest/api/3/issue/') ?? 'jira'
          !! $stdin.contains('viewer') ?? 'viewer' !! 'issue';
my %a = (%answers{$which} // {}).Hash;
my $exit = %a<exit> // 0;
if $exit {
    $*ERR.print("curl: ($exit) failed\n");
    print "\n000";
    exit $exit;
}
print to-json(%a<body> // {}, :!pretty), "\n", %a<code> // 200;
exit 0;
