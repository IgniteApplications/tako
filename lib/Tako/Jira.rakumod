use JSON::Fast;
use Tako::Ticket;
use Tako::Linear;

#| A Jira Cloud ticket for a run (docs/api.md §28, ADR-028): parsing a
#| pasted URL, the optional email and token per site in ~/.tako/jira.json
#| (0600), one GET to `https://<site>/rest/api/3/…` through `curl` with
#| `user = "email:token"` on stdin, and which tracker a pasted ref names
#| (§28.2). A site's token goes only to that saved site, never to the host
#| of a pasted URL. The token is never in an argument, an environment, an
#| event, a response body, an error text or a log line.
unit module Tako::Jira;

my constant SECONDS = Tako::Ticket::SECONDS;

our $NOT-ANY-TICKET is export = 'Not a ticket. Paste a Linear or Jira URL, or an id like ABC-123.';
our $NOT-A-SITE     is export = 'Not a Jira Cloud site. Use <name>.atlassian.net.';
our $NOT-ACCEPTED   is export = 'Jira did not accept this email and token.';

my token host { <[a..z0..9]> <[a..z0..9-]> ** 0..62 }
my token jid  { <[A..Za..z]> <[A..Za..z0..9_]>* '-' <[0..9]>+ }

#| `<sub>.atlassian.net`, lower-cased, or Nil.
sub site-ok($host --> Str) {
    return Nil unless $host ~~ Str;
    my $h = $host.lc;
    $h ~~ /^ <&host> '.atlassian.net' $/ ?? $h !! Nil
}

#| `https://<site>/browse/<id>`: the link Tako builds, never Jira's.
sub browse-url(Str $site, Str $id --> Str) { "https://$site/browse/$id" }

#| `{id, site, url}` from a pasted Jira Cloud URL, or Nil (api.md §28.2):
#| `https://<sub>.atlassian.net/browse/<id>` (then `/`, `?`, `#` or the
#| end), or any path on such a site with `selectedIssue=<id>` in the query.
sub parse-jira($ref --> Hash) is export {
    return Nil unless $ref ~~ Str;
    my $s = $ref.trim;
    return Nil unless $s ~~ /:i ^ 'https://' (<-[/?#\s@:]>+) (<[/?#]> \S* | $) $/;
    my $site = site-ok(~$0) // return Nil;
    my $rest = ~$1;
    my $id;
    if $rest ~~ /^ '/browse/' (<&jid>) <?before <[/?#]> | $> / { $id = ~$0 }
    elsif $rest ~~ /^ <-[?#]>* '?' <-[#]>*? <?after <[?&]>> 'selectedIssue=' (<&jid>) <?before <[&#]> | $> / { $id = ~$0 }
    else { return Nil }
    return Nil if $id.chars > 20;
    $id .= uc;
    %( id => $id, :$site, url => browse-url($site, $id) )
}

# --- The sites file -----------------------------------------------------------------

sub sites-file(IO::Path $home --> IO::Path) is export { $home.add('.tako/jira.json') }

#| E45's `site`: a host or a URL; its host, lower-cased, when it is
#| `<sub>.atlassian.net`; else Nil.
sub site-of($given --> Str) is export {
    return Nil unless $given ~~ Str;
    my $s = $given.trim;
    $s .= subst(/:i ^ 'https://'/, '');
    return Nil if $s.contains('://');
    site-ok($s.split(/<[/?#]>/, 2)[0])
}

#| One line, an `@`, no `:` (curl splits `user` at the first one), at most 254 characters.
sub email-shape($email --> Bool) is export {
    so $email ~~ Str && $email.chars <= 254 && $email.contains('@') && $email !~~ / ':' | <:Cc> /
}

#| Printable ASCII, no space, at most 500 characters.
sub token-shape($token --> Bool) is export { so $token ~~ Str && $token ~~ /^ <[\x21..\x7E]> ** 1..500 $/ }

#| The saved sites, each `{site, email, token, saved}`; entries of another
#| shape are left out.
sub read-sites(IO::Path :$home! --> List) is export {
    my $j = Tako::Ticket::read-secret(sites-file($home)) // return ();
    ($j<sites> ~~ Positional ?? $j<sites>.list !! ()).grep({
        $_ ~~ Associative && site-ok(.<site>) && .<site> eq .<site>.lc && email-shape(.<email>) && token-shape(.<token>)
    }).map(*.Hash).List
}

my $file-lock = Lock.new;       # one read-change-write of jira.json at a time

#| Adds SITE's entry, or replaces the one with the same host; other sites stay.
sub save-site(Str $site, Str $email, Str $token, IO::Path :$home! --> IO::Path) is export {
    $file-lock.protect: {
        my @sites = read-sites(:$home).grep(*<site> ne $site);
        @sites.push: %( :$site, :$email, :$token, saved => Tako::Ticket::now-text() );
        Tako::Ticket::write-secret(sites-file($home), { sites => @sites.sort(*<site>).Array })
    }
}

#| Removes SITE's entry; the last one removed deletes the file.
sub remove-site(Str $site, IO::Path :$home! --> Bool) is export {
    $file-lock.protect: {
        my @sites = read-sites(:$home).grep(*<site> ne $site);
        return Tako::Ticket::remove-secret(sites-file($home)) unless @sites;
        Tako::Ticket::write-secret(sites-file($home), { sites => @sites.Array });
        True
    }
}

# --- The call ----------------------------------------------------------------------

#| The config curl reads from stdin: the URL on the saved site, JSON
#| accepted, the email and token as `user` (curl builds the Basic header),
#| and the status code after the body. GET; no `location`: a 3xx is not followed.
sub jira-config(Str $site, Str $path, Str $email, Str $token --> Str) is export {
    my &q = &Tako::Ticket::quoted;
    ("url = {q("https://$site$path")}",
     "header = {q('Accept: application/json')}",
     "user = {q("$email:$token")}",
     |Tako::Ticket::config-tail()).join("\n") ~ "\n"
}

#| One GET to a saved site: `{data}` (a JSON object), or `{fail}` with one
#| of `curl`, `timeout`, `unreachable` (also 5xx and an answer that is no
#| JSON object), `refused` (401, 403), `missing` (404), `busy` (429), `odd`.
sub jira-call(%site, Str $path, :@curl = ('curl',) --> Hash) is export {
    my $site = site-ok(%site<site>) // return %( fail => 'odd' );   # never a host that is no saved site
    my %c = Tako::Ticket::curl(jira-config($site, $path, %site<email>, %site<token>), :@curl);
    return %c if %c<fail>;
    given %c<code> {
        when 401 | 403 { return %( fail => 'refused' ) }
        when 404       { return %( fail => 'missing' ) }
        when 429       { return %( fail => 'busy' ) }
        when 200       { }
        when * >= 500  { return %( fail => 'unreachable' ) }
        default        { return %( fail => 'odd' ) }
    }
    my $j = try from-json(%c<body>);
    $j ~~ Associative ?? %( data => $j ) !! %( fail => 'unreachable' )
}

#| The plain words of a failed call to read a ticket (api.md §28.4).
sub jira-error(Str $fail, Str $id --> Str) is export {
    given $fail {
        when 'curl'        { $NO-CURL }
        when 'timeout'     { "Jira could not be reached (timeout after {SECONDS} s)." }
        when 'refused'     { 'Jira refused the email and token. Jira tokens expire after at most a year; add a new one.' }
        when 'missing'     { "Jira has no ticket $id this token can see." }
        when 'busy'        { 'Jira is busy; try again in a minute.' }
        default            { 'Jira could not be reached.' }
    }
}

# --- Which tracker a ref names (api.md §28.2) -----------------------------------------

#| The tracker a pasted ref names: `{tracker, id, url, site?}`, or `{error}`
#| (a 400). A URL names its tracker and site; a bare id goes to the one
#| tracker and site set up. LINEAR: a Linear key is saved; SITES: the
#| saved Jira sites.
sub resolve-ref($ref, Bool :$linear = False, :@sites --> Hash) is export {
    return %( error => $NOT-ANY-TICKET ) unless $ref ~~ Str;
    my $s = $ref.trim;
    with parse-ticket($s) { return %( tracker => 'linear', |$_ ) if .<url>.defined }
    with parse-jira($s)   { return %( tracker => 'jira', |$_ ) }
    return %( error => $NOT-ANY-TICKET ) unless $s ~~ /^ <&jid> $/;
    if @sites && !$linear {
        return %( error => "Several Jira sites are set up. Paste the ticket's URL." ) if @sites > 1;
        return %( error => $NOT-ANY-TICKET ) if $s.chars > 20;
        my $site = @sites[0]<site>;
        return %( tracker => 'jira', id => $s.uc, :$site, url => browse-url($site, $s.uc) );
    }
    return %( error => "Both Linear and Jira are set up. Paste the ticket's URL." ) if @sites;
    with parse-ticket($s) { return %( tracker => 'linear', |$_ ) }
    %( error => $NOT-ANY-TICKET )
}

# --- The memo of E44 (api.md §28.5) -------------------------------------------------

#| The server's memo of what Jira said per site and ticket id, for 5
#| minutes. Lost on restart: it is Jira's data, not run state.
class Memo {
    has IO::Path $.home is required;
    has @.curl = ('curl',);
    has Real $.fresh = 300;
    has $!store;                     # "site id" -> { ticket, checked, at }

    submethod TWEAK() { $!store = Tako::Ticket::Store.new(:$!fresh) }

    #| How many calls went to Jira (tests).
    method calls(--> Int) { $!store.calls }

    #| E44 without `ref`: each saved site, its email, and that it has a token.
    method sites(--> List) {
        read-sites(:$!home).map({ %( site => .<site>, email => .<email>, token => True ) }).List
    }

    method saved(--> List) { read-sites(:$!home) }

    sub mkey(Str $site, Str $id --> Str) { "$site $id" }

    #| E44's answer for a parsed Jira ticket `{id, site, url}`: with the
    #| token of the saved site of exactly that host, the memo when fresh,
    #| else one call; a failed call keeps the last memo. No saved site: the
    #| parse, and no call.
    method lookup(%p --> Hash) {
        my %base = tracker => 'jira', id => %p<id>, url => browse-url(%p<site>, %p<id>);
        my $entry = read-sites(:$!home).first(*<site> eq %p<site>);
        return %( tracker => 'jira', credentials => False, ticket => %base, checked => Any, error => Any )
            without $entry;
        my $k = mkey(%p<site>, %p<id>);
        my $m = $!store.get($k);
        return %( tracker => 'jira', credentials => True, ticket => $m<ticket>, checked => $m<checked>, error => Any )
            if $!store.is-fresh($m);
        $!store.count;
        my %r = jira-call($entry, "/rest/api/3/issue/{%p<id>}?fields=summary,status", :@!curl);
        if !%r<fail> {
            # Only texts of the expected shape: an odd answer still shows "SHOP-42 ↗".
            my $j = %r<data>;
            my %t = %base;
            %t<id> = $j<key>.uc if $j<key> ~~ Str && $j<key> ~~ /^ <&jid> $/ && $j<key>.chars <= 20;
            my $fields = $j<fields> ~~ Associative ?? $j<fields> !! {};
            with Tako::Ticket::text($fields<summary>, 255) { %t<title> = $_ }
            with Tako::Ticket::text(($fields<status> ~~ Associative ?? $fields<status><name> !! Any), 60) { %t<state> = $_ }
            my %e = $!store.put($k, %t);
            return %( tracker => 'jira', credentials => True, ticket => %t, checked => %e<checked>, error => Any );
        }
        %( tracker => 'jira', credentials => True, ticket => ($m ?? $m<ticket> !! %base),
           checked => ($m ?? $m<checked> !! Any), error => jira-error(%r<fail>, %p<id>) )
    }

    #| The ticket a run freezes (E11, E4, E41): the parse, plus title and
    #| state from the memo when it has that site and id. Never a call.
    method frozen(%p --> Hash) {
        my %t = tracker => 'jira', id => %p<id>, url => browse-url(%p<site>, %p<id>);
        with $!store.get(mkey(%p<site>, %p<id>)) -> $m {
            %t<title> = $_ with $m<ticket><title>;
            %t<state> = $_ with $m<ticket><state>;
        }
        %t
    }

    #| A row's Jira ticket with title and state from the memo when it has
    #| its site (from its link) and id (E1, E33); as logged otherwise.
    method overlay($t) {
        return $t unless $t ~~ Associative && $t<id> ~~ Str && $t<url> ~~ Str;
        my $site = ($t<url> ~~ /^ 'https://' (<-[/]>+) '/browse/' /) ?? site-ok(~$0) !! Nil;
        return $t without $site;
        my $m = $!store.get(mkey($site, $t<id>)) // return $t;
        %( |$t, |(title => $_ with $m<ticket><title>), |(state => $_ with $m<ticket><state>) )
    }

    #| E45: checks the email and token with `/rest/api/3/myself` on that
    #| site, saves them only when Jira answers 200. `{site, name}`, or
    #| `{status, error}`.
    method set-site($given, $email, $token --> Hash) {
        my $site = site-of($given) // return %( status => 400, error => $NOT-A-SITE );
        return %( status => 400, error => $NOT-ACCEPTED ) unless email-shape($email) && token-shape($token);
        $!store.count;
        my %r = jira-call(%( :$site, :$email, :$token ), '/rest/api/3/myself', :@!curl);
        given %r<fail> // '' {
            when 'curl'    { return %( status => 502, error => $NO-CURL ) }
            when 'timeout' | 'unreachable' | 'busy' {
                return %( status => 502, error => 'Jira could not be reached; nothing was saved.' );
            }
        }
        return %( status => 400, error => $NOT-ACCEPTED ) if %r<fail>;
        save-site($site, $email, $token, :$!home);
        $!store.clear("$site ");
        %( :$site, name => Tako::Ticket::text(%r<data><displayName>, 255) )
    }

    #| E45 with `token: null`: removes that site's entry. `{site}`, or `{status, error}`.
    method remove-site($given --> Hash) {
        my $site = site-of($given) // return %( status => 400, error => $NOT-A-SITE );
        remove-site($site, :$!home);
        $!store.clear("$site ");
        %( :$site )
    }
}
