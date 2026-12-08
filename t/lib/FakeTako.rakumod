#| A Tako stand-in for `tako fire` tests (api.md §44.3, §47.4), shared by
#| t/59-schedules and t/62-notify: E13 answers (or not, as another program;
#| `pages` when given), E79 answers `fire`, E1 answers `rows` in turn (the
#| last repeats; 'fail' a 500).
unit class FakeTako;
use JSON::Fast;

has %.fire;
has Int $.fire-status = 200;
has Bool $.silent = False;         # closes the connection to E79 without an answer
has @.rows;
has Bool $.other = False;
has $.pages;                       # E13's `pages` (§47.4); none when undefined
has Int $.port;
has $!tap;
has atomicint $.reads = 0;
method start(--> FakeTako) {
    $!tap = IO::Socket::Async.listen('127.0.0.1', 0).tap(-> $conn {
        my $got = Buf.new;
        $conn.Supply(:bin).tap(-> $b {
            $got.append($b);
            my $text = $got.decode('latin-1');
            if $text.contains("\r\n\r\n") {
                my ($head, $body) = $text.split("\r\n\r\n", 2);
                my $len = ($head ~~ /:i 'content-length:' \s* (\d+)/) ?? +$0 !! 0;
                if $body.chars >= $len {
                    my ($method, $path) = $head.lines[0].words;
                    if $!silent && $path.ends-with('/fire') { $conn.close }
                    else {
                        my ($status, $json) = self.answer($method, $path);
                        my $out = to-json($json, :!pretty);
                        $conn.print("HTTP/1.1 $status X\r\nContent-Type: application/json\r\nContent-Length: {$out.encode.elems}\r\n"
                                  ~ "Connection: close\r\n\r\n$out").then({ $conn.close });
                    }
                }
            }
        });
    });
    $!port = await $!tap.socket-port;
    self
}
method answer(Str $method, Str $path) {
    return (404, { error => 'not here' }) if $!other;
    return (200, %( projects => [], |(pages => $_ with $!pages) )) if $path eq '/api/projects';
    return ($!fire-status, %!fire) if $method eq 'POST' && $path.ends-with('/fire');
    if $path.ends-with('/runs') {
        my $n = $!reads⚛++;
        my $r = @!rows[min($n, @!rows.end)];
        return $r ~~ Str ?? (500, { error => 'boom' }) !! (200, { runs => [%( id => 'r1', |$r.Hash ).item] });
    }
    (404, { error => 'No such endpoint.' })
}
method stop { $!tap.close }
