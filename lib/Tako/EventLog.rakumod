use JSON::Fast;

#| The append-only event log of one run (docs/runner.md §3).
#| One JSON object per line. `seq` counts up from 1 without gaps, `time`
#| carries the zone. Each line is written and the file closed before
#| `append` returns, so a crash leaves at most one truncated last line.
unit class Tako::EventLog;

has IO::Path $.path is required;
has Lock $!lock = Lock.new;

#| Every complete event in the file, in order. A line that does not parse
#| (a crash in the middle of a write) is left out; it can only be the last
#| line written before that crash. Read as utf8-c8 so a write cut inside a
#| multibyte character does not make the whole log unreadable.
sub read-events(IO::Path:D $path --> List) is export {
    return () unless $path.e;
    my @events;
    for $path.slurp(:enc<utf8-c8>).lines -> $line {
        next unless $line.trim;
        my $event = try from-json($line);
        next unless $event ~~ Associative && $event<seq> ~~ Int;
        @events.push: $event;
    }
    @events.List
}

method events(--> List) { read-events($!path) }

#| Writes one event and returns it with `seq` and `time` filled in.
#| `%fields` holds `type` and everything else; seq and time are ours.
method append(%fields --> Hash) {
    $!lock.protect: {
        my @events = self.events;
        my $seq = @events ?? @events.tail<seq> + 1 !! 1;
        my %event = :$seq, time => now-with-zone(), |%fields;
        my $line = event-line(%event) ~ "\n";
        # A truncated last line from a crash must not swallow this event:
        # start on a fresh line.
        my $text = $!path.e && $!path.s && $!path.slurp(:bin).tail != 10
            ?? "\n" ~ $line !! $line;
        my $fh = $!path.open(:a);
        $fh.print($text);
        $fh.flush;
        $fh.close;
        %event
    }
}

#| ISO 8601 with the local offset, to the second: 2026-11-25T10:02:11+01:00.
sub now-with-zone(--> Str) is export {
    DateTime.now.truncated-to('second').Str
}

#| One event as one line, the common fields first so a human can read it.
sub event-line(%event --> Str) is export {
    my @first = <seq time type block exec>.grep({ %event{$_}:exists });
    my @rest  = %event.keys.grep({ $_ ∉ @first }).sort;
    '{' ~ (|@first, |@rest).map({ to-json($_) ~ ':' ~ to-json(%event{$_}, :!pretty) }).join(',') ~ '}'
}
