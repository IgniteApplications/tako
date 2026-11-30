use JSON::Fast;
use Tako::Ticket;

#| A Linear ticket for a run (docs/api.md §26, ADR-026): parsing a pasted
#| URL or id, the optional personal key in ~/.tako/linear.json (0600), and
#| the one call to Linear, through `curl` with the key and the query on
#| stdin. The key is never in an argument, an environment, an event, a
#| response body, an error text or a log line. The secret file, the curl
#| call and the memo store are the shared ticket seam (Tako::Ticket, §28.3).
unit module Tako::Linear;

my constant ENDPOINT = 'https://api.linear.app/graphql';
my constant SECONDS  = Tako::Ticket::SECONDS;

our $NOT-A-TICKET is export = 'Not a Linear ticket. Paste its URL or an id like ABC-123.';
our $NO-CURL      is export = "curl not found; the ticket's title and state need it.";

#| `{id, url}` from a pasted URL or id, or Nil (api.md §26.1). The id is
#| upper-cased, at most 20 characters; `url` is the URL without query and
#| fragment (with `https://` in front when it was left out), Nil for a bare id.
sub parse-ticket($ref --> Hash) is export {
    return Nil unless $ref ~~ Str;
    my $s = $ref.trim;
    my token id { <[A..Za..z]> <[A..Za..z0..9]>* '-' <[0..9]>+ }
    my ($id, $url);
    if $s ~~ /^ ('https://')? 'linear.app/' <-[/?#\s]>+ '/issue/' (<&id>) <?before '/' | '?' | '#' | $> / {
        $id = ~$1;
        $url = $s.subst(/<[?#]> .* $/, '');
        $url = "https://$url" unless $url.starts-with('https://');
    }
    elsif $s ~~ /^ <&id> $/ { $id = $s }
    else { return Nil }
    return Nil if $id.chars > 20;
    %( id => $id.uc, url => $url // Any )
}

# --- The key ---------------------------------------------------------------------

sub key-file(IO::Path $home --> IO::Path) is export { $home.add('.tako/linear.json') }

#| The saved key, or Nil.
sub read-key(IO::Path :$home! --> Str) is export {
    my $j = Tako::Ticket::read-secret(key-file($home));
    $j && $j<key> ~~ Str && $j<key>.chars ?? $j<key> !! Nil
}

#| Writes `{"key", "saved"}` to ~/.tako/linear.json: a new temp file made
#| 0600 before a byte is written, then renamed over the old one.
sub save-key(Str $key, IO::Path :$home! --> IO::Path) is export {
    Tako::Ticket::write-secret(key-file($home), { :$key, saved => Tako::Ticket::now-text() })
}

#| Removes the file, and any temp copy a crash left between write and rename.
sub remove-key(IO::Path :$home! --> Bool) is export { Tako::Ticket::remove-secret(key-file($home)) }

#| Whether a text can be a key at all: printable ASCII, no space or quote.
sub key-shape($key --> Bool) is export {
    so $key ~~ Str && $key ~~ /^ <[\x21..\x7E] - [\"\\]> ** 1..400 $/
}

# --- The call ----------------------------------------------------------------------

my &quoted = &Tako::Ticket::quoted;

#| The config curl reads from stdin: the URL, the headers (the key among
#| them), the body, and the status code after the body.
sub curl-config(Str $query, Str $key --> Str) is export {
    ("url = {quoted(ENDPOINT)}",
     "header = {quoted('Content-Type: application/json')}",
     "header = {quoted("Authorization: $key")}",       # a personal key: no Bearer (probe, finding 7)
     "data-binary = {quoted(to-json({ :$query }, :!pretty))}",
     |Tako::Ticket::config-tail()).join("\n") ~ "\n"
}

#| The arguments of every call (Tako::Ticket::curl-args): `-q` first, the
#| config from stdin, https only, 5 s.
sub curl-args(--> List) is export { Tako::Ticket::curl-args() }

#| One GraphQL query to Linear: `{data}`, or `{fail}` with one of
#| `curl` (not found), `timeout`, `unreachable`, `refused` (the key),
#| `graphql` (an error Linear gave, such as no such issue).
sub linear-call(Str $query, Str $key, :@curl = ('curl',) --> Hash) is export {
    my %c = Tako::Ticket::curl(curl-config($query, $key), :@curl);
    return %c if %c<fail>;
    my ($body, $code) = %c<body code>;
    return %( fail => 'refused' ) if $code == 401 | 403;
    my $j = try from-json($body);
    if $j ~~ Associative && $j<errors> ~~ Positional && $j<errors> {
        my $auth = $j<errors>.first({
            $_ ~~ Associative && .<extensions> ~~ Associative
            && ((.<extensions><code> // '') eq 'AUTHENTICATION_ERROR' || (.<extensions><type> // '') ~~ /:i auth/)
        });
        return %( fail => $auth ?? 'refused' !! 'graphql', data => $j<data> );
    }
    return %( fail => 'unreachable' ) if $code >= 500 || $j !~~ Associative || $j<data> !~~ Associative;
    %( data => $j<data> )
}

#| The plain words of a failed call to read a ticket (api.md §26.3).
sub ticket-error(Str $fail, Str $id --> Str) is export {
    given $fail {
        when 'curl'        { $NO-CURL }
        when 'timeout'     { "Linear could not be reached (timeout after {SECONDS} s)." }
        when 'unreachable' { 'Linear could not be reached.' }
        when 'refused'     { 'Linear refused the key. Add a new one.' }
        default            { "Linear has no ticket $id this key can see." }
    }
}

# --- The memo of E39 (api.md §26.3) -------------------------------------------------

#| The server's memo of what Linear said per ticket id, for 5 minutes. Lost
#| on restart: it is Linear's data, not run state.
class Memo is export {
    has IO::Path $.home is required;
    has @.curl = ('curl',);
    has Real $.fresh = 300;
    has $!store;                     # id -> { ticket, checked, at }

    submethod TWEAK() { $!store = Tako::Ticket::Store.new(:$!fresh) }

    #| How many calls went to Linear (tests).
    method calls(--> Int) { $!store.calls }

    method has-key(--> Bool) { read-key(:$!home).defined }

    method clear() { $!store.clear }

    #| E39's answer for a parsed ticket `%p`: with a key, the memo when
    #| fresh, else one call; a failed call keeps the last memo.
    method lookup(%p --> Hash) {
        my $key = read-key(:$!home);
        return %( key => False, ticket => %p, checked => Any, error => Any ) without $key;
        my $m = $!store.get(%p<id>);
        return %( key => True, ticket => $m<ticket>, checked => $m<checked>, error => Any )
            if $!store.is-fresh($m);
        my $q = "\{ issue(id: \"{%p<id>}\") \{ identifier title url state \{ name type } } }";
        $!store.count;
        my %r = linear-call($q, $key, :@!curl);
        my $issue = (%r<data> // {})<issue>;
        if !%r<fail> && $issue ~~ Associative && $issue<identifier> ~~ Str {
            # Only texts of the expected shape: an odd answer still shows "ABC-123 ↗".
            my $url = $issue<url> ~~ Str && $issue<url>.starts-with('https://linear.app/') ?? $issue<url> !! %p<url>;
            my $state = $issue<state> ~~ Associative ?? $issue<state><name> !! Any;
            my %t = id => $issue<identifier>, :$url,
                    title => $issue<title> ~~ Str ?? $issue<title> !! Any,
                    state => $state ~~ Str ?? $state !! Any;
            my %entry = $!store.put(%p<id>, %t);
            return %( key => True, ticket => %t, checked => %entry<checked>, error => Any );
        }
        %( key => True, ticket => ($m ?? $m<ticket> !! %p), checked => ($m ?? $m<checked> !! Any),
           error => ticket-error(%r<fail> // 'graphql', %p<id>) )
    }

    #| The ticket a run freezes (E11, E4, E41): the parse, plus title and
    #| state (and Linear's url) from the memo when it has the id. Never a call.
    method frozen(%p --> Hash) {
        my %t = id => %p<id>, url => %p<url> // Any;
        with $!store.get(%p<id>) -> $m {
            %t<url> = $_ with $m<ticket><url>;
            %t<title> = $_ with $m<ticket><title>;
            %t<state> = $_ with $m<ticket><state>;
        }
        %t
    }

    #| A row's ticket with title and state from the memo when it has the
    #| id (E1, E33); the ticket as logged otherwise. A new hash.
    method overlay($t) {
        return $t unless $t ~~ Associative && $t<id> ~~ Str;
        my $m = $!store.get($t<id>) // return $t;
        %( |$t, |(title => $_ with $m<ticket><title>), |(state => $_ with $m<ticket><state>) )
    }

    #| E40: checks the key with `{ viewer { name } }`, saves it only when
    #| Linear accepts it. `{name}`, or `{status, error}`.
    method set-key(Str $key --> Hash) {
        return %( status => 400, error => 'Linear did not accept this key.' ) unless key-shape($key);
        $!store.count;
        my %r = linear-call('{ viewer { name } }', $key, :@!curl);
        given %r<fail> // '' {
            when 'curl'                  { return %( status => 502, error => $NO-CURL ) }
            when 'timeout' | 'unreachable' {
                return %( status => 502, error => 'Linear could not be reached; the key was not saved.' );
            }
            when 'refused' | 'graphql'   { return %( status => 400, error => 'Linear did not accept this key.' ) }
        }
        my $viewer = (%r<data> // {})<viewer>;
        return %( status => 400, error => 'Linear did not accept this key.' ) unless $viewer ~~ Associative;
        save-key($key, :$!home);
        self.clear;
        %( name => $viewer<name> // Any )
    }

    method remove-key(--> Bool) {
        my $ok = remove-key(:$!home);
        self.clear;
        $ok
    }
}
