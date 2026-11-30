use JSON::Fast;
use Tako::Git :on-path;

#| The ticket seam that Linear and Jira share (docs/api.md §28.3, ADR-028):
#| a secret file in ~/.tako (0600 before a byte, a new temp file renamed
#| into place, leftover temp copies removed), one `curl` call with the whole
#| config on stdin, the memo store, and the texts kept from an answer.
#| Nothing here names a tracker; Tako::Linear and Tako::Jira are the two
#| adapters on it. Nothing is exported: the adapters call it by its full name.
unit module Tako::Ticket;

our constant SECONDS = 5;

# --- The secret file ----------------------------------------------------------------

#| The temp copies a write left behind, crashed between write and rename.
sub strays(IO::Path $file --> List) {
    my $name = $file.basename;
    ((try $file.parent.dir(test => { .starts-with("$name.") && .ends-with('.tmp') }).eager) // ()).List
}

#| One write or removal at a time: each removes the temp copies, and so
#| would remove another write's temp file before its rename.
my $lock = Lock.new;

#| Writes DATA as JSON to FILE: leftover temp copies removed, then a new
#| temp file made 0600 before a byte is written, then renamed over the old one.
our sub write-secret(IO::Path $file, %data --> IO::Path) {
    $lock.protect: { write-secret-now($file, %data) }
}

sub write-secret-now(IO::Path $file, %data --> IO::Path) {
    $file.parent.mkdir;
    try .unlink for strays($file);
    my $tmp = $file.parent.add("{$file.basename}.{$*PID}-{(^1_000_000).pick}.tmp");
    LEAVE { try $tmp.unlink if $tmp.e }   # a failed write leaves no copy of the secret
    my $fh = $tmp.open(:x);          # a new file only, never one planted under that name
    $tmp.chmod(0o600);               # before a byte is written
    $fh.print(to-json(%data, :!pretty, :sorted-keys));
    $fh.close;
    $tmp.rename($file);
    $file
}

#| Removes FILE and any temp copy a crash left (it holds the secret too).
our sub remove-secret(IO::Path $file --> Bool) {
    $lock.protect: {
        try .unlink for strays($file);
        $file.e ?? so(try $file.unlink) !! True
    }
}

#| The JSON object in FILE, or Nil.
our sub read-secret(IO::Path $file) {
    return Nil unless $file.f;
    my $j = try from-json($file.slurp);
    $j ~~ Associative ?? $j !! Nil
}

our sub now-text(--> Str) { DateTime.now.truncated-to('second').Str }

# --- The call ------------------------------------------------------------------------

#| A value for a curl config file: in double quotes, `\` and `"` escaped.
our sub quoted(Str $s --> Str) { '"' ~ $s.trans(['\\', '"', "\n", "\r"] => ['\\\\', '\\"', '\\n', '\\r']) ~ '"' }

#| The lines every config ends with: quiet, errors on stderr, and the
#| status code on its own line after the body.
our sub config-tail(--> List) { ('silent', 'show-error', 'write-out = "\n%{http_code}"') }

#| The arguments of every call: `-q` first, so no ~/.curlrc adds a proxy,
#| a redirect, a trace file or verbose output with the secret; the config
#| from stdin, https only, 5 s.
our sub curl-args(--> List) { ('-q', '--config', '-', '--proto', '=https', '--max-time', ~SECONDS) }

#| Runs curl with CONFIG on stdin: `{code, body}`, or `{fail}` with one of
#| `curl` (not found), `timeout`, `unreachable` (any other curl failure).
our sub curl(Str $config, :@curl = ('curl',) --> Hash) {
    my $proc = Proc::Async.new(:w, tool-path(@curl[0]), |@curl[1 .. *], |curl-args());
    my ($out, $err) = '', '';
    $proc.stdout.tap({ $out ~= $_ }, quit => -> $ { });      # a failed spawn quits both: said below
    $proc.stderr.tap({ $err ~= $_ }, quit => -> $ { });
    my $done = $proc.start;
    my $ok = try { await $proc.ready; True };
    return %( fail => 'curl' ) unless $ok;
    try { await $proc.print($config); $proc.close-stdin };
    await Promise.anyof($done, Promise.in(SECONDS * 3));
    unless $done {
        try $proc.kill(SIGKILL);
        return %( fail => 'timeout' );
    }
    my $exit = (try $done.result.exitcode) // -1;
    return %( fail => 'timeout' ) if $exit == 28;
    return %( fail => 'unreachable' ) unless $exit == 0;
    my ($body, $code) = $out ~~ / ^ (.*) \n (\d**3) \s* $ / ?? (~$0, +$1) !! ($out, 0);
    %( :$code, :$body )
}

# --- The texts kept from an answer ---------------------------------------------------

#| A text of at most MAX characters with control characters removed, or
#| Nil when it is no text or nothing is left.
our sub text($v, Int $max --> Str) {
    return Nil unless $v ~~ Str;
    my $t = $v.subst(/<:Cc>/, '', :g).trim;
    $t.chars ?? $t.substr(0, $max) !! Nil
}

# --- The memo store ------------------------------------------------------------------

#| What a tracker said per key, with when it said it; `fresh` seconds
#| count as fresh. In the server's memory only.
class Store {
    has Real $.fresh = 300;
    has %!memo;                      # key -> { ticket, checked, at }
    has Lock $!lock = Lock.new;
    has atomicint $!calls = 0;

    method calls(--> Int) { ⚛$!calls }
    method count() { $!calls⚛++ }
    method get(Str $k) { $!lock.protect({ %!memo{$k} }) }
    method is-fresh($m --> Bool) { so $m && now - $m<at> < $!fresh }

    #| Keeps TICKET under K, checked now; the entry.
    method put(Str $k, %ticket --> Hash) {
        my %entry = ticket => %ticket, checked => now-text(), at => now;
        $!lock.protect: { %!memo{$k} = %entry };
        %entry
    }

    #| Forgets every key, or those that start with PREFIX.
    method clear(Str $prefix = '') {
        $!lock.protect: { %!memo{$_}:delete for %!memo.keys.grep(*.starts-with($prefix)) }
    }
}
