#!/usr/bin/env raku
# A stand-in for `tako serve` (t/52-app.rakutest): `serve --port N --mode M`.
# tako: answers GET /api/projects with {"projects":[]}, ends on SIGINT or after 5 min.
# crash: prints a line and exits 1. stubborn: like tako, but ignores SIGINT.
my %*SUB-MAIN-OPTS = :named-anywhere;
sub MAIN('serve', Int :$port!, Str :$mode = 'tako') {
    if $mode eq 'crash' { say "port $port is in use — use --port N"; exit 1 }
    say "fake Tako on $port";
    $*OUT.flush;
    my $answer = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 15\r\n"
               ~ "Connection: close\r\n\r\n" ~ '{"projects":[]}';
    react {
        whenever IO::Socket::Async.listen('127.0.0.1', $port) -> $conn {
            whenever $conn.Supply.lines { if /^ \s* $/ { $conn.print($answer).then({ $conn.close }) } }
        }
        whenever signal(SIGINT) { done unless $mode eq 'stubborn' }
        # Started detached by app-open: a test killed half-way (Ctrl+C reaches no
        # background job) must not leave it running (api.md §37.7).
        whenever Promise.in(300) { done }
    }
}
