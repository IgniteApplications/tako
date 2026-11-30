#| Whether a project is framework ready (docs/api.md §14, ADR-015): E13's
#| `readiness`. A view of the disk, read on every call and never stored or
#| written. Skill folders are checked for existence only; their contents
#| are never read.
unit module Tako::Readiness;

use Tako::Runs;
use Tako::Claude;

#| The user's skills a ready project needs, in the order E13 lists them
#| (api.md §14.1; veto: a framework field instead).
our @READY-SKILLS is export = <build-prompt walkthrough create-agents>;

#| The names of the `.claude/agents/*.md` files in DIR's `.claude/agents`,
#| sorted; `claude` (built in) is never listed.
sub agent-files(IO::Path $dir --> List) is export {
    my $agents = $dir.add('.claude/agents');
    return () unless $agents.d;
    ((try $agents.dir(test => *.ends-with('.md')).grep(*.f).eager) // ())
        .map(*.basename.subst(/ '.md' $ /, '')).grep(* ne 'claude').sort.List
}

#| Where skill NAME is: `repository` (the project's `.claude/skills/NAME`),
#| `home` (`~/.claude/skills/NAME`), or Nil. A folder, or a link to one.
sub skill-found(Str $name, IO::Path :$repo!, IO::Path :$home! --> Str) is export {
    return 'repository' if $repo.add(".claude/skills/$name").d;
    return 'home'       if $home.add(".claude/skills/$name").d;
    Nil
}

# template-infos per project, keyed by every template file's path and
# content: parsing is the slow part (0.3 s), reading is not. The content
# itself is the key (an exact compare; a pure-Raku SHA-256 of it costs as
# much as the parse).
my %memo;
my $memo-lock = Lock.new;

sub infos(IO::Path :$repo!, IO::Path :$home! --> List) {
    my $key = template-files(:$repo, :$home).map({ "{.absolute}\0{(try .slurp) // ''}" }).join("\0\0");
    with $memo-lock.protect({ %memo{$repo.absolute} }) -> $m {
        return $m<infos> if $m<key> eq $key;
    }
    my @infos = template-infos(:$repo, :$home);
    $memo-lock.protect({ %memo{$repo.absolute} = %( :$key, infos => @infos.List ) });
    @infos.List
}

#| The `missing` of one template: each `agent` parameter whose default has
#| no agent file (agent-path: the repository, then ~), in parameter order.
#| A parameter without a default, or with the built-in `claude`, is never
#| missing.
sub missing-agents(%info, IO::Path :$repo!, IO::Path :$home! --> List) {
    %info<parameters>.list.grep({
        .<kind> eq 'agent' && .<default> ~~ Str && .<default>.chars && .<default> ne 'claude'
    }).grep({
        !(try agent-path(.<default>, :$repo, :$home))
    }).map({ %( name => .<default>, parameter => .<name> ) }).List
}

#| E13 `readiness` of the project at REPO whose framework is FRAMEWORK
#| (api.md §14.2).
sub readiness(IO::Path :$repo!, IO::Path :$home!, Str :$framework --> Hash) is export {
    my @repository = agent-files($repo);
    my @skills = @READY-SKILLS.map(-> $name { %( :$name, found => skill-found($name, :$repo, :$home) ) });
    my @templates = infos(:$repo, :$home).map(-> %i {
        %( name => %i<name>, source => %i<source>, missing => missing-agents(%i, :$repo, :$home).Array )
    });
    %( ready     => so(@repository && !@skills.first(!*<found>.defined) && ($framework // '') eq 'full'),
       agents    => %( repository => @repository.Array, home => agent-files($home).Array ),
       skills    => @skills.Array,
       templates => @templates.Array )
}
