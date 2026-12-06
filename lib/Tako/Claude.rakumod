use JSON::Fast;
use Tako::Base64;
use Tako::Usage;
use Tako::Git :on-path;
use Tako::Accounts;

#| Everything Tako knows about Claude Code's command line and its
#| stream-json output (docs/runner.md §5, §7, §8). The parsing is pure; only
#| `invoke` starts a process.
unit module Tako::Claude;

# --- Starting a stage ---------------------------------------------------------

#| A random (version 4) UUID, chosen by Tako before the process exists.
sub new-session-id(--> Str) is export {
    my @b = (^256).roll(16);
    @b[6] = (@b[6] +& 0x0f) +| 0x40;
    @b[8] = (@b[8] +& 0x3f) +| 0x80;
    my $hex = @b.map({ .fmt('%02x') }).join;
    ($hex.substr(0, 8), $hex.substr(8, 4), $hex.substr(12, 4),
     $hex.substr(16, 4), $hex.substr(20, 12)).join('-')
}

#| The arguments that make Claude Code run as the agent NAME and able to
#| return a verdict (decided 2026-11-25). `--json-schema` needs the hidden
#| `StructuredOutput` tool, which an agent file with a `tools:` line does not
#| get, so the agent is passed inline with that tool added. The agent file is
#| read from the repository, then from ~/.claude/agents. Fails (cannot
#| start) when neither has it. `read-only` switches the editing tools off
#| (R2, blocks inside `parallel`).
#| The built-in agent `claude` is plain Claude Code (ADR-009): no agent
#| file, no `--agent`; a `claude.md` agent file replaces it.
sub agent-args(Str $name, IO::Path :$repo!, IO::Path :$home = $*HOME,
               Bool :$read-only --> List) is export {
    my $file = agent-path($name, :$repo, :$home);
    if $file ~~ Failure && $name eq 'claude' {
        $file.handled = True;
        return ($read-only ?? ('--disallowedTools', 'Edit,Write,NotebookEdit') !! ()).List;
    }
    return $file if $file ~~ Failure;
    my %agent = agent-file($file.slurp);
    # No `model` here: `--model` is the only source of the model (api.md
    # §24.4), so the run's choice cannot be overridden by the file's.
    my %inline = description => %agent<description> // $name,
                 prompt      => %agent<body>;
    with %agent<tools> -> @tools {
        %inline<tools> = [|@tools.grep(* ne 'StructuredOutput'), 'StructuredOutput'];
    }
    my @args = '--agents', to-json({ $name => %inline }, :!pretty), '--agent', $name;
    @args.append: '--disallowedTools', 'Edit,Write,NotebookEdit' if $read-only;
    @args.List
}

#| Where the agent file NAME is: the repository, then ~/.claude/agents.
sub agent-path(Str $name, IO::Path :$repo!, IO::Path :$home = $*HOME) is export {
    my @places = $repo.add(".claude/agents/$name.md"),
                 $home.add(".claude/agents/$name.md");
    @places.first(*.e)
        // fail "Agent $name not found in {@places.map(*.Str).join(' or ')}"
}

#| The model a stage runs on: the agent file's `model:` (an alias such as
#| `sonnet` or a full id), else the user's own model (user-model), else
#| `default`. A skill, a missing agent file and `inherit` fall back the
#| same way. Every stage gets `--model`: without it, an isolated stage ran
#| on an uncached default model at twice the cost (observed 2026-11-25),
#| and `--setting-sources project,local` drops the user's setting (ADR-006).
sub stage-model(Str $performer, Str :$default!, IO::Path :$repo!,
                IO::Path :$home = $*HOME --> Str) is export {
    my $fallback = user-model(:$home) // $default;
    return $fallback if $performer.starts-with('/');
    my $file = agent-path($performer, :$repo, :$home);
    if $file ~~ Failure { $file.handled = True; return $fallback }
    my $model = agent-file($file.slurp)<model>;
    $model && $model ne 'inherit' ?? $model !! $fallback
}

#| The values of `--effort` Claude Code 2.1.332 knows (model-effort probe,
#| finding 2). Any other value only warns there, so Tako refuses it.
our @EFFORTS is export = <low medium high xhigh max>;

#| The effort a stage's agent file asks for: its `effort:` line when it is
#| one of @EFFORTS, else Nil (no `--effort`; Claude Code picks). A skill
#| and a missing agent file have none (api.md §24.1).
sub stage-effort(Str $performer, IO::Path :$repo!, IO::Path :$home = $*HOME --> Str) is export {
    return Nil if $performer.starts-with('/');
    my $file = agent-path($performer, :$repo, :$home);
    if $file ~~ Failure { $file.handled = True; return Nil }
    my $effort = agent-file($file.slurp)<effort>;
    $effort.defined && $effort ∈ @EFFORTS ?? $effort !! Nil
}

#| Why `model` cannot be passed to `--model`, or Nil (api.md §24.2): an
#| alias or a full id, 1 to 100 characters of letters, digits, `.`, `_`,
#| `-`, `:`, `[`, `]`, the first a letter. Whether Claude Code knows the
#| name is its own check (`unrecognized_model`, §24.4).
sub model-problem($model --> Str) is export {
    $model ~~ Str && $model ~~ /^ <[a..zA..Z]> <[a..zA..Z0..9._:\[\]-]> ** 0..99 $/
        ?? Nil
        !! 'model: an alias (opus, sonnet, haiku) or a full model id like claude-opus-5-5: '
           ~ 'letters, digits and . _ - : [ ], at most 100 characters.'
}

#| Why `effort` cannot be passed to `--effort`, or Nil; Nil (JSON null) is
#| allowed and means none (api.md §24.2).
sub effort-problem($effort --> Str) is export {
    !$effort.defined || ($effort ~~ Str && $effort ∈ @EFFORTS)
        ?? Nil
        !! "effort: one of {@EFFORTS.join(', ')}, or null for Claude Code's default."
}

#| The model the user set for Claude Code: the `model` key of
#| ~/.claude/settings.json, and nothing else of that file. Nil when the
#| file, the key or a text value is missing.
sub user-model(IO::Path :$home = $*HOME --> Str) is export {
    my $file = $home.add('.claude/settings.json');
    return Nil unless $file.f;
    my $settings = try from-json($file.slurp);
    my $model = $settings ~~ Associative ?? $settings<model> !! Nil;
    $model ~~ Str && $model.trim ?? $model.trim !! Nil
}

#| How long Claude Code keeps an idle conversation (api.md §42.6): the
#| `cleanupPeriodDays` key of ~/.claude/settings.json, read as `user-model`
#| reads `model`, and nothing else of that file. `{days, from}`: an integer
#| of at least 1 is `from` settings; else 30 days, `from` default. Tako
#| never writes that file.
sub cleanup-days(IO::Path :$home = $*HOME, IO::Path :$config --> Hash) is export {
    # api.md §45.13: another account's folder holds its own settings.
    my $file = ($config // $home.add('.claude')).add('settings.json');
    my $settings = $file.f ?? (try from-json($file.slurp)) !! Nil;
    my $days = $settings ~~ Associative ?? $settings<cleanupPeriodDays> !! Nil;
    # Not a Bool (an Int in Raku: `true` would be 1 day).
    $days ~~ Int && $days !~~ Bool && $days >= 1 ?? %( :$days, from => 'settings' ) !! %( days => 30, from => 'default' )
}

#| Tako's own plugin at ~/.tako/plugins/tako-user (ADR-006, route A).
#| Stages run with `--setting-sources project,local`, which leaves out the
#| user's CLAUDE.md and extra directories but also the user's skills; this
#| plugin brings the skills back: its `skills` is one link to
#| ~/.claude/skills (a symlink; on Windows a directory junction if the
#| symlink fails). Made when missing, never changed after. Returns `dir`
#| and, when the skills could not be linked, `note` (also written to
#| `<dir>/skills-not-linked.txt`); the stages then run without them.
sub user-plugin(IO::Path :$home = $*HOME, Bool :$windows = $*DISTRO.is-win --> Hash) is export {
    my $dir = $home.add('.tako/plugins/tako-user');
    my $manifest = $dir.add('.claude-plugin/plugin.json');
    unless $manifest.e {
        $manifest.parent.mkdir;
        $manifest.spurt(to-json({ name => 'tako-user', version => '0.0.1' },
                                :!pretty, :sorted-keys) ~ "\n");
    }
    my %out = :$dir;
    my $skills = $dir.add('skills');
    my $source = $home.add('.claude/skills');
    my $why = $dir.add('skills-not-linked.txt');
    return %out if $skills.l || $skills.e;     # made before (a link, or a junction)
    return %out unless $source.d;              # no user skills: nothing to bring back
    my $error = link-dir($source, $skills, :$windows);
    if $error {
        %out<note> = "User skills are not available to stages: $error";
        try $why.spurt("%out<note>\n");        # the folder may be what refused the link
    }
    else { try $why.unlink if $why.e }
    %out
}

#| Makes `link` point at the directory `target`. Returns '' or the reason
#| it could not.
sub link-dir(IO::Path $target, IO::Path $link, Bool :$windows --> Str) {
    my @errors;
    try { $target.symlink($link) }
    return '' if $link.d;
    @errors.push: "symlink: {$! ?? $!.message !! 'no link appeared'}";
    if $windows {
        my $p = run 'cmd', '/c', 'mklink', '/J', ~$link, ~$target, :out, :merge;
        my $said = $p.out.slurp(:close).trim;
        return '' if $link.d;
        @errors.push: "mklink /J: {$said || 'exit ' ~ $p.exitcode}";
    }
    @errors.join('; ')
}

#| The frontmatter fields Tako needs and the body of an agent file.
#| `tools` may be a comma list, a flow list (`[Read, Edit]`) or a YAML list.
sub agent-file(Str $text is copy --> Hash) is export {
    $text .= subst(/^ \x[FEFF]/, '');      # a byte order mark from an editor
    my @lines = $text.lines;
    return { body => $text } unless @lines && @lines[0].trim eq '---';
    my $end = (1 ..^ @lines).first({ @lines[$_].trim eq '---' })
        // return { body => $text };
    my %out = body => @lines[$end + 1 .. *].join("\n").trim ~ "\n";
    my $key;
    for @lines[1 ..^ $end] -> $line {
        if $line ~~ /^ (<[\w-]>+) ':' \h* (.*) $/ {
            $key = ~$0;
            my $value = (~$1).trim;
            if $key eq 'tools' {
                %out<tools> = [$value.subst(/^ '[' | ']' $/, '', :g).split(',')».&unquote.grep(*.chars)];
            }
            elsif $key eq any <description model color effort> {
                %out{$key} = unquote($value) if $value;
            }
        }
        elsif $key && $key eq 'tools' && $line ~~ /^ \h* '-' \h* (.+) / {
            %out<tools>.push: unquote(~$0);
        }
    }
    %out
}

#| A YAML scalar without the quotes around it, if both ends have the same one.
sub unquote(Str $s --> Str) {
    my $t = $s.trim;
    $t ~~ /^ (<["']>) .* $0 $/ && $t.chars > 1 ?? $t.substr(1, *-1) !! $t
}

#| The JSON schema every stage returns its ending in: a verdict from the
#| declared values (if any) and a question for the human (if any).
sub ending-schema(@verdicts, Bool :$verdict-required --> Str) is export {
    my %props = question => {
        type => 'string',
        description => 'Only when you cannot finish without an answer from the human: '
                     ~ 'the question to ask. Leave it out when you finished the task. '
                     ~ 'Never put a report or a summary here.',
    };
    %props<verdict> = { type => 'string', enum => @verdicts.Array,
                        description => 'Your verdict on the task.' } if @verdicts;
    my %schema = type => 'object', properties => %props;
    %schema<required> = ['verdict'] if @verdicts && $verdict-required;
    to-json(%schema, :!pretty, :sorted-keys)
}

#| The full argument list for one call. `mode` is `fresh` (a new session
#| with Tako's id) or `resume` (continue that session). Every call runs
#| without the user's settings, on an explicit model. `framework` is what
#| Tako::Framework's framework-flags gives for the run (runner.md §7);
#| absent means `legacy`: Tako's user plugin (ADR-006, route A), no prompt,
#| no extra settings, exactly the flags before frameworks.
sub cli-args(Str :$message!, Str :$session!, Str :$mode!, :@performer-args,
             Str :$schema!, Str :$model!, :$effort, :$plugin-dir, :$max-turns,
             :$mcp-config, :%settings, :%framework --> List) is export {
    my %fw = framework-or-legacy(%framework);
    my @args = '-p', $message,
        '--output-format', 'stream-json', '--verbose',
        ($mode eq 'resume' ?? '--resume' !! '--session-id'), $session,
        '--json-schema', $schema,
        '--permission-mode', 'acceptEdits',
        '--permission-prompts', 'none',
        '--setting-sources', 'project,local',
        |(%fw<skills> ?? ('--plugin-dir', ~$plugin-dir) !! ()),
        '--model', $model,
        '--forward-subagent-text';      # api.md §25.1: a subagent's words for its card (V24)
    @args.append: '--effort', $effort if $effort.defined;      # api.md §24.4: only when chosen
    @args.append: '--max-turns', ~$max-turns if $max-turns;
    @args.append: '--append-system-prompt-file', ~$_ with %fw<prompt-file>;
    # One --settings JSON: the V14 read rule of a stage in a worktree, the
    # rules' keys (api.md §40.1) and the framework's (runner.md §7), merged
    # list by list. Only when it is not empty.
    my %all = merge-settings(%settings, %fw<settings>);
    @args.append: '--settings', to-json(%all, :!pretty, :sorted-keys) if %all;
    @args.append: mcp-args($mcp-config);
    @args.append: @performer-args;
    @args.List
}

#| The parts of Tako's one `--settings` JSON merged into one (api.md
#| §40.1): an object merges key by key at any depth and a list appends the
#| next one's items it lacks, so `permissions.allow` (V14's read rule) and
#| each `hooks` event keep every entry; any other value: the later wins.
sub merge-settings(*@parts --> Hash) is export {
    my sub merge($a, $b) {
        return $b unless $a.defined;
        if $a ~~ Associative && $b ~~ Associative {
            my %out = $a.Hash;
            %out{.key} = merge(%out{.key}, .value) for $b.pairs;
            return %out;
        }
        if $a ~~ Positional && $b ~~ Positional {
            my %seen = $a.map({ to-json($_, :!pretty, :sorted-keys) => True });
            return [|$a, |$b.grep({ !%seen{to-json($_, :!pretty, :sorted-keys)}++ })];
        }
        $b
    }
    my %all;
    %all = merge(%all, $_) for @parts.grep(Associative);
    %all
}

#| The environment of every Claude Code process Tako starts, stage or
#| chat: Tako's own, plus `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1`, so
#| subagents run inside the turn and a turn ends at one `result` (api.md
#| §10.1, runner.md V18; measured with Claude Code 2.1.332).
#| `account` (`{id, dir}`, api.md §45.3): `CLAUDE_CONFIG_DIR` is removed
#| for `default` (none given), even when BASE has it, and set to `dir` for
#| any other account.
sub claude-env(%base = %*ENV, :%account --> Hash) is export {
    env-for(%( |%base, CLAUDE_CODE_DISABLE_BACKGROUND_TASKS => '1' ), %account)
}

# --- Reading the stream -------------------------------------------------------

#| The parts of one call's stream lines the runner acts on.
#| A subagent's lines (any line with a `parent_tool_use_id`) are skipped:
#| its text and its tool calls are not the main thread's reply (api.md §25.6).
sub outcome-of(@lines --> Hash) is export {
    my %o = denied => [], text => [];
    for @lines -> $j {
        next unless $j ~~ Associative;
        next if $j<parent_tool_use_id>.defined;
        given $j<type> // '' {
            when 'system' {
                %o<session> = $j<session_id> if ($j<subtype> // '') eq 'init';
                %o<denied>.push: $j if ($j<subtype> // '') eq 'permission_denied';
            }
            when 'assistant' {
                # api.md §24.3: the main thread's model (a subagent's line is skipped above).
                %o<model> = $j<message><model>
                    if $j<message> ~~ Associative && $j<message><model> ~~ Str;
                for ($j<message><content> // []).list -> $c {
                    next unless $c ~~ Associative;
                    if $c<type> eq 'text' { %o<text>.push: $c<text> }
                    elsif $c<type> eq 'tool_use' && $c<name> ne 'StructuredOutput' {
                        %o<text> = [];     # only the reply after the last tool call
                    }
                }
            }
            when 'rate_limit_event' {
                my $info = $j<rate_limit_info> // {};
                my $status = $info<status> // '';
                if !$status.starts-with('allowed') && $info<resetsAt> {
                    %o<limit> = $info<resetsAt>;
                }
            }
            when 'result' { %o<result> = $j }
        }
    }
    with %o<result> -> $r {
        %o<denied>.append: ($r<permission_denials> // []).list;
    }
    %o
}

#| What one finished call means, given the verdict values the block needs.
#| `kind`: finished, question, permission, limit, no-conversation,
#| session-conflict, or failed (with `class` and `detail`).
sub classify(%call, @verdicts --> Hash) is export {
    my %o = %call<outcome> // outcome-of(%call<lines> // []);
    return failed('cannot-start', %call<spawn-error>) if %call<spawn-error>;
    return failed('no-progress', 'No line from Claude Code within the time limit')
        if %call<no-progress>;
    my $r = %o<result>;
    unless $r {
        return { kind => 'limit', resets => %o<limit> } if %o<limit>;
        my $stderr = (%call<stderr> // '').trim;
        return not-logged-in() if says-not-logged-in($stderr);
        return %( kind => 'session-conflict', detail => $stderr )
            if $stderr ~~ /:i 'already in use'/;
        return failed('process-died',
            "Ended without a result (exit {%call<exit> // '?'})"
            ~ ($stderr ?? ": {$stderr.lines.head}" !! ''));
    }
    my $subtype = $r<subtype> // '';
    my $errors  = ($r<errors> // []).join('; ');
    if $subtype eq 'success' && !$r<is_error> {
        my $so = $r<structured_output> // {};
        $so = {} unless $so ~~ Associative;
        my $question = $so<question>;
        return %( kind => 'question', text => $question )
            if $question ~~ Str && $question.trim;
        my $verdict = $so<verdict>;
        if @verdicts && !($verdict.defined && $verdict ∈ @verdicts) {
            return failed('missing-verdict', $verdict.defined
                ?? "Verdict '$verdict' is not one of {@verdicts.join(' | ')}"
                !! "No verdict; expected one of {@verdicts.join(' | ')}");
        }
        return { kind => 'permission', :$verdict, denied => %o<denied> } if %o<denied>;
        return { kind => 'finished', :$verdict };
    }
    return failed('turn-limit', 'error_max_turns') if $subtype eq 'error_max_turns';
    with unknown-model($r) { return failed('cannot-start', $_) }
    return not-logged-in() if result-not-logged-in($r);
    return { kind => 'limit', resets => %o<limit> } if %o<limit>;
    return %( kind => 'no-conversation', detail => $errors )
        if $errors ~~ /'No conversation found'/;
    failed('service', $errors || $r<api_error_status> || $subtype || 'error')
}

#| The detail of a result that failed because Claude Code does not know
#| the model (`unrecognized_model` in `errors` or `result`, api.md §24.4),
#| or Nil. Retrying cannot help: the class is `cannot-start`.
sub unknown-model($result --> Str) is export {
    return Nil unless $result ~~ Associative;
    my $text = (|($result<errors> // []).list, $result<result> // '').grep(Str).join("\n");
    return Nil unless $text.contains('unrecognized_model');
    my $name = ($text ~~ / '"model"' \s* ':' \s* '"' (<-["]>+) '"' /) ?? ~$0 !! Nil;
    $name.defined ?? "Claude Code does not know the model \"$name\". Pick another model."
                  !! 'Claude Code does not know the model. Pick another model.'
}

#| The model Claude really ran in LINES (one call or one turn): the
#| `message.model` of the last main-thread `assistant` line; Nil when the
#| stream named none (api.md §24.3).
sub real-model(@lines --> Str) is export {
    outcome-of(@lines)<model> // Nil
}

sub failed($class, $detail --> Hash) {
    { kind => 'failed', :$class, detail => ~$detail }
}

#| A process on an account with no login (api.md §45.10): `cannot-start`,
#| never retried; `login` tells the runner to name the login command.
sub not-logged-in(--> Hash) { %( |failed('cannot-start', 'Not logged in'), :login ) }

#| Whether a `result` line says Claude Code has no login (api.md §45.10).
sub result-not-logged-in($result --> Bool) is export {
    return False unless $result ~~ Associative;
    so (|($result<errors> // []).list, $result<result> // '').grep(Str).first(&says-not-logged-in)
}

#| The reply text of a call: the assistant's text after its last tool call,
#| else the result text when it is not the structured output.
sub reply-text(%outcome --> Str) is export {
    my $text = (%outcome<text> // []).join("\n\n").trim;
    return $text if $text;
    my $r = %outcome<result> // return '';
    ($r<structured_output>.defined || !($r<result> ~~ Str)) ?? '' !! $r<result>
}

#| Cost and tokens of one execution from all its stream lines. The cost in a
#| result line is a running total for the session; a call's own cost is the
#| difference from the previous total (verified 2026-11-19). A total lower
#| than the previous one means a new session began (a fresh start after
#| "No conversation found"), so it counts in full.
sub exec-totals(@lines --> Hash) is export {
    my ($cost, $prev, $input, $output) = 0, 0, 0, 0;
    for @lines.grep({ $_ ~~ Associative && ($_<type> // '') eq 'result' }) -> $r {
        my $total = $r<total_cost_usd> // 0;
        $cost += $total >= $prev ?? $total - $prev !! $total;
        $prev  = $total;
        my $u = $r<usage> // {};
        $input  += ($u<input_tokens> // 0) + ($u<cache_creation_input_tokens> // 0)
                 + ($u<cache_read_input_tokens> // 0);
        $output += $u<output_tokens> // 0;
    }
    { cost => ($cost * 1_000_000).round / 1_000_000, usage => { :$input, :$output } }
}

#| A stream file's lines cut into calls, each starting at its `system/init`.
sub split-calls(@lines --> List) is export {
    my @calls;
    for @lines -> $j {
        @calls.push: [] if !@calls || ($j ~~ Associative && ($j<type> // '') eq 'system'
                                        && ($j<subtype> // '') eq 'init');
        @calls.tail.push: $j;
    }
    @calls.map(*.List).List
}

sub read-stream(IO::Path $file --> List) is export {
    return () unless $file.e;
    $file.lines.map({ try from-json($_) }).grep(Associative).List
}

# --- Spend per agent (api.md §43.2) -----------------------------------------------

#| A call's tokens as `[input, cache write, cache read, output]` from a
#| `message.usage` or `result.usage` (snake case) or a `modelUsage` entry
#| (camel case); Nil when it holds none.
sub usage-tokens($u --> List) is export {
    return List unless $u ~~ Associative;
    my @k = <input_tokens inputTokens>, <cache_creation_input_tokens cacheCreationInputTokens>,
            <cache_read_input_tokens cacheReadInputTokens>, <output_tokens outputTokens>;
    my @t = @k.map(-> @names { @names.map({ $u{$_} }).first({ $_ ~~ Real && $_ !~~ Bool }) });
    @t.first(*.defined).defined ?? @t.map({ $_ // 0 }).List !! List
}

#| The weight of one call's tokens (api.md §43.2): input + 1.25 × cache
#| write + 0.1 × cache read + 5 × output. `u`: a usage (as usage-tokens
#| reads it) or the four numbers.
sub usage-weight($u --> Real) is export {
    my @t = $u ~~ Positional ?? $u.list !! (usage-tokens($u) // return 0);
    @t[0] + 1.25 * @t[1] + 0.1 * @t[2] + 5 * @t[3]
}

#| A fresh state for `spend-feed`: the message ids seen, each agent's call
#| (`task_started`: agent id -> {tool_use, type}), the owner of each
#| `tool_use` (id -> agent id, '' for the main thread), the running cost
#| (as `exec-totals`) and the open segment.
sub spend-state(--> Hash) is export {
    %( seen => {}, calls => {}, owner => {}, prev => 0, running => 0, open => spend-segment() )
}

#| The open segment: its messages (`{who, agent, model, t}`, `t` the four
#| numbers of the message's first line), the index of each agent's last
#| message, each agent's final output from its `tool_use_result`, and the
#| subagent calls made from the main thread.
sub spend-segment(--> Hash) { %( msgs => [], last => {}, final => {}, uses => {} ) }

#| The row a line's tokens count for (api.md §43.2 steps 2, 3): '' for the
#| main thread, else the `subagent_type` of the top subagent, walked up
#| through `task_started.tool_use_id` and the line holding that call. A
#| broken chain: the line's own `subagent_type`.
sub spend-who($line, %state --> Str) {
    return '' unless $line<parent_tool_use_id>;
    my $own = $line<subagent_type> ~~ Str && $line<subagent_type>.chars ?? $line<subagent_type> !! 'subagent';
    my $agent = $line<agent_id> // return $own;
    my %walked;
    loop {
        return $own if %walked{$agent}++;
        my $call = %state<calls>{$agent} // return $own;
        my $owner = %state<owner>{$call<tool_use> // ''} // return $own;
        return $call<type> // $own if $owner eq '';
        $agent = $owner;
    }
}

#| A segment closed by RESULT (api.md §43.2, "Output tokens"): every
#| message's tokens as its row's, with the output corrected. An `assistant`
#| line carries the usage of the message's start, whose output is far too
#| low (v27: 143 of 4713). Known exactly: the main thread's tokens
#| (`result.usage`) and each subagent's last message's output (its
#| `tool_use_result.usage`). The rest of each model's output
#| (`model_usage_since_last_result`, else `modelUsage`) is shared evenly by
#| the messages of that model whose output is not known.
sub close-segment(%open, $result --> Hash) {
    my $mu = ($result<model_usage_since_last_result> ~~ Associative && $result<model_usage_since_last_result>.elems)
        ?? $result<model_usage_since_last_result> !! $result<modelUsage>;
    my %models;
    for ($mu ~~ Associative ?? $mu.kv !! ()) -> $model, $u {
        next unless $u ~~ Associative && $u<costUSD> ~~ Real;
        my @t = usage-tokens($u) // next;
        %models{$model} = %( cost => $u<costUSD>, weight => usage-weight(@t), output => @t[3] );
    }
    my @msgs = %open<msgs>.map({ %( |$_, t => [|.<t>], known => False ) });
    # The main thread: result.usage holds its exact tokens, when it used one model.
    my @main = @msgs.grep(*<agent> eq '');
    with usage-tokens($result<usage>) -> @t {
        if @main && @main.map(*<model>).unique == 1 {
            .<t> = [0, 0, 0, 0] for @main;
            @main[0]<t> = [|@t];
            .<known> = True for @main;
        }
    }
    # Each subagent's last message: its final output.
    for %open<final>.kv -> $agent, $out {
        with %open<last>{$agent} -> $i { @msgs[$i]<t>[3] = $out; @msgs[$i]<known> = True }
    }
    for %models.kv -> $model, %m {
        my @of = @msgs.grep(*<model> eq $model);
        my @unknown = @of.grep(!*<known>);
        next unless @unknown;
        my $left = %m<output> - [+] @of.grep(*<known>).map(*<t>[3]);
        next unless $left > [+] @unknown.map(*<t>[3]);
        .<t>[3] = $left / @unknown for @unknown;
    }
    my %tokens;
    for @msgs -> %m {
        my $sum := %tokens{%m<who>}{%m<model>} //= [0, 0, 0, 0];
        $sum[$_] += %m<t>[$_] for ^4;
    }
    %( :%tokens, uses => %open<uses>, :%models )
}

#| Feeds one stream line to `state`. Returns the segment a `result` line
#| closes: `tokens` (row -> model -> [input, cache write, cache read,
#| output], each `message.id` once, output corrected by close-segment),
#| `uses` (subagent type -> calls from the main thread), `models` (model ->
#| {cost, weight, output} of the call) and `running`, the execution's
#| running cost after it; else Nil.
sub spend-feed(%state, $line --> Hash) is export {
    return Hash unless $line ~~ Associative;
    my %open := %state<open>;
    given $line<type> // '' {
        when 'assistant' {
            my $m = $line<message>;
            return Hash unless $m ~~ Associative;
            my $from = $line<parent_tool_use_id> ?? ($line<agent_id> // "\0") !! '';
            for ($m<content> ~~ Positional ?? $m<content>.list !! ()).grep(Associative) -> $c {
                %state<owner>{$c<id>} = $from if ($c<type> // '') eq 'tool_use' && $c<id> ~~ Str;
            }
            with $m<id> { return Hash if %state<seen>{$_}++ }
            my @t = usage-tokens($m<usage>) // return Hash;
            return Hash unless usage-weight(@t) > 0;
            %open<last>{$from} = %open<msgs>.elems if $from ne '';
            %open<msgs>.push: %( who => spend-who($line, %state), agent => $from, model => $m<model> // '', t => @t );
        }
        when 'user' {
            my $r = $line<tool_use_result>;
            return Hash unless $r ~~ Associative && $r<agentId> ~~ Str;
            my @t = usage-tokens($r<usage>) // return Hash;
            %open<final>{$r<agentId>} = @t[3];
        }
        when 'system' {
            return Hash unless ($line<subtype> // '') eq 'task_started';
            my $type = $line<subagent_type> ~~ Str ?? $line<subagent_type> !! 'subagent';
            %state<calls>{$_} = %( tool_use => $line<tool_use_id>, :$type ) with $line<task_id>;
            %open<uses>{$type}++ if (%state<owner>{$line<tool_use_id> // ''} // "\0") eq '';
        }
        when 'result' {
            my $total = $line<total_cost_usd> ~~ Real ?? $line<total_cost_usd> !! 0;
            %state<running> += $total >= %state<prev> ?? $total - %state<prev> !! $total;
            %state<prev> = $total;
            my %closed = |close-segment(%open, $line), running => %state<running>;
            %state<open> = spend-segment();
            return %closed;
        }
    }
    Hash
}

#| Dollars per row over a stretch made of SEGMENTS (api.md §43.2 steps 4
#| to 6): each row's weight × its model's price, the price being the
#| stretch's `modelUsage` cost ÷ the same weight of its tokens. `main`:
#| the main thread's dollars; `subagents`: type -> dollars; `uses`; `unsplit`
#| when no `result` has `modelUsage`, a message's model is not in it, or no
#| message has usage.
sub stretch-spend(@segments --> Hash) is export {
    my (%cost, %weight, %w, %uses);
    for @segments -> %s {
        for %s<models>.kv -> $m, %u { %cost{$m} += %u<cost>; %weight{$m} += %u<weight> }
        for %s<tokens>.kv -> $who, %by { %w{$who}{$_} += usage-weight(%by{$_}) for %by.keys }
        %uses{$_} += %s<uses>{$_} for %s<uses>.keys;
    }
    my %out = main => 0, subagents => {}, :%uses, unsplit => False;
    my $sum = 0;
    for %w.kv -> $who, %by {
        for %by.kv -> $m, $weight {
            unless %weight{$m} && %weight{$m} > 0 { %out<unsplit> = True; next }
            my $d = $weight * %cost{$m} / %weight{$m};
            $sum += $d;
            if $who eq '' { %out<main> += $d } else { %out<subagents>{$who} += $d }
        }
    }
    %out<unsplit> = True unless $sum > 0;
    %out
}

#| api.md §43.2: dollars per agent in LINES, a stretch of stream lines;
#| as `stretch-spend` gives them. The main thread counts for the
#| execution's performer, which the caller knows.
sub spend-by-agent(@lines --> Hash) is export {
    my %state = spend-state();
    stretch-spend(@lines.map({ spend-feed(%state, $_) }).grep(*.defined).List)
}

#| The tokens per row in LINES after the correction of close-segment
#| (api.md §43.2): row ('' the main thread) -> [input, cache write, cache
#| read, output], over every model.
sub spend-tokens(@lines --> Hash) is export {
    my %state = spend-state();
    my %out;
    for @lines.map({ spend-feed(%state, $_) }).grep(*.defined) -> %s {
        for %s<tokens>.kv -> $who, %by {
            my $sum := %out{$who} //= [0, 0, 0, 0];
            for %by.values -> @t { $sum[$_] += @t[$_] for ^4 }
        }
    }
    %out
}

# --- Running one call ---------------------------------------------------------

#| Starts Claude Code, writes every stdout line to the stream file as it
#| arrives, and returns what happened: `lines` (parsed), `outcome`,
#| `stderr`, `exit`, `no-progress`, `spawn-error`. Input is closed right
#| after the start, after `input` when given (E53's diff, api.md §29.9). No line for `no-progress` seconds ends the process.
#| On Windows, a command that does not start is tried once more as
#| `<command>.cmd` (an npm install of Claude Code). With `home`, each
#| usage reading goes to `<home>/.tako/usage.json` (Tako::Usage).
#| `stoppable`: a call no runner owns, which `end-calls` ends.
#| `account` (`{id, dir}`, api.md §45.3, §45.5): the environment of that
#| account, and its readings go under it; none is `default`.
sub invoke(@command, @args, IO::Path :$cwd!, IO::Path :$stream!,
           Real :$no-progress = 600, IO::Path :$home, Str :$input, Bool :$stoppable, :%account --> Hash) is export {
    my %call = invoke-once(@command, @args, :$cwd, :$stream, :$no-progress, :$home, :$input, :$stoppable, :%account);
    if %call<spawn-error> && windows-fallback(@command) -> @cmd {
        my %again = invoke-once(@cmd, @args, :$cwd, :$stream, :$no-progress, :$home, :$input, :$stoppable, :%account);
        %call = %again unless %again<spawn-error>;
    }
    %call
}

# Calls no runner owns (E35's read, E53's draft): nothing takes them up
# again, so they end with the server (api.md §37.3). A stage's call is not
# here: the next start recovers it (runner.md §6).
my Lock $calls-lock .= new;
my %calls;                          # home path -> { WHICH of the Proc::Async -> (it, its start Promise) }

#| Ends HOME's stoppable calls: SIGTERM, then SIGKILL for any still
#| running 2 s later. Returns how many there were.
sub end-calls(IO::Path :$home! --> Int) is export {
    my @c = $calls-lock.protect({ (%calls{$home.absolute}:delete // {}).values.List });
    try .[0].kill(SIGTERM) for @c;
    await Promise.anyof(Promise.allof(@c.map(*[1])), Promise.in(2)) if @c;
    try .[0].kill(SIGKILL) for @c.grep({ .[1].status ~~ Planned });
    @c.elems
}

#| E35's read (api.md §31.1), also made by the runner before a budget check
#| on a stale reading (§23.4, §32.5): `claude -p "/usage"` (usage-args, no
#| model call, no tokens) in `~/.tako/tmp/usage`. Its `usage_report` goes
#| to `~/.tako/usage.json` (and `usage.jsonl`). A reply without one falls
#| back to the haiku call (refresh-args, about $0.002, its cost to
#| `usage.jsonl`) unless `fallback` is False (a poll: it would spend tokens
#| every few minutes). `{usage}`, or `{error}` in plain words when Claude
#| Code is missing (`missing` True too) or gives no reading.
#|
#| One read per home and account at a time (api.md §31.2, §45.5): a call
#| while one runs for the same account (the server's button or poll, a
#| runner's budget check) starts no second process; it waits for that one
#| and gets its answer. Two accounts read at once. `account` (`{id, dir}`):
#| the read runs with that account's environment and files its reading
#| under it; none is `default`.
my Lock $usage-lock .= new;
my %usage-reads;                    # "home path\0account id" -> Promise of the read running for it
sub usage-refresh(@claude, IO::Path :$home!, Bool :$fallback = True, :%account --> Hash) is export {
    my $key = "{$home.absolute}\0{%account<id> // 'default'}";
    my ($running, $mine) = $usage-lock.protect: {
        with %usage-reads{$key} { ($_, False) } else { %usage-reads{$key} = Promise.new; (%usage-reads{$key}, True) }
    };
    return await $running unless $mine;
    my $vow = $running.vow;
    my %r;
    {
        # In a block of its own: a LEAVE fires on every exit, reached or not.
        LEAVE {
            $usage-lock.protect({ %usage-reads{$key}:delete });
            $vow.keep(%r || %( error => 'The usage refresh failed.' ));
        }
        %r = usage-read(@claude, :$home, :$fallback, :%account);
    }
    %r
}

#| E35's read itself (usage-refresh, which lets one run at a time).
sub usage-read(@claude, IO::Path :$home!, Bool :$fallback!, :%account --> Hash) {
    my $id = %account<id> // 'default';
    return %( :missing, error => "Claude Code not found (\"{@claude.join(' ')}\"). Install it, or start Tako with --claude." )
        unless @claude && command-found(@claude[0]);
    my $cwd = $home.add('.tako/tmp/usage');
    try $cwd.mkdir;
    return %( error => "Cannot make the folder {$cwd.Str}." ) unless $cwd.d;
    my %call = usage-call(@claude, usage-args(), :$cwd, :$home, :%account);
    return %( usage => read-usage(:$home, account => $id) ) if !%call<spawn-error> && %call<lines>.first({ usage-of($_).defined });
    return %( error => %call<spawn-error> ) if %call<spawn-error>;
    return %( error => "Claude Code's /usage answered without usage numbers ({why-not(%call)})." ) unless $fallback;
    %call = usage-call(@claude, refresh-args(), :$cwd, :$home, :%account);
    return %( error => %call<spawn-error> ) if %call<spawn-error>;
    record-cost(exec-totals(%call<lines>)<cost>, :$home, account => $id);
    return %( error => "Claude Code answered without usage numbers ({why-not(%call)})." )
        unless %call<lines>.first({ usage-of($_).defined });
    %( usage => read-usage(:$home, account => $id) )
}

#| One call of E35's in `cwd`; its stream file is deleted after.
sub usage-call(@claude, @args, IO::Path :$cwd!, IO::Path :$home!, :%account --> Hash) {
    my $stream = $cwd.add("stream-{$*PID}-{(^1_000_000_000).pick}.jsonl");
    my %call = invoke(@claude, @args, :$cwd, :$stream, :no-progress(60), :$home, :stoppable, :%account);
    try $stream.unlink;
    %call
}

sub why-not(%call --> Str) { (%call<stderr> // '').trim.lines.head // "exit {%call<exit> // '?'}" }

#| `claude.cmd` for `claude` on Windows; empty when there is nothing to try.
sub windows-fallback(@command, Bool :$windows = $*DISTRO.is-win --> List) is export {
    return () unless $windows && @command && !@command[0].IO.extension;
    (@command[0] ~ '.cmd', |@command[1 .. *]).List
}

#| True when COMMAND (the first word of `--claude`) can be started: a path
#| to a file, or a name found in a folder of PATH. On Windows a name also
#| counts with each PATHEXT extension (`claude.cmd` from npm), in either
#| case: Windows file names ignore case, PATHEXT is upper case.
sub command-found(Str $command, :%env = %*ENV, Bool :$windows = $*DISTRO.is-win --> Bool) is export {
    return False unless $command.chars;
    my @exts = $windows
        ?? ('', |(%env<PATHEXT> // '.COM;.EXE;.BAT;.CMD').split(';').grep(*.chars).map({ |($_, .lc) }).unique)
        !! ('',);
    my sub runnable(IO::Path $p) { $p.f && ($windows || $*DISTRO.is-win || $p.x) }   # .x means little on Windows
    return so @exts.first({ runnable(($command ~ $_).IO) }).defined
        if $command.contains('/') || ($windows && $command.contains('\\'));
    # Never a relative folder (POSIX): start-command would not start it.
    for (%env<PATH> // '').split($windows ?? ';' !! ':').grep({ .chars && ($windows || .IO.is-absolute) }) -> $dir {
        return True if @exts.first({ runnable($dir.IO.add($command ~ $_)) }).defined;
    }
    False
}

#| The command as it is started (POSIX): a bare first word (no `/`) becomes
#| its absolute path in the absolute PATH folders (Tako::Git's on-path),
#| never one in a relative folder such as `.`: Claude Code runs with its cwd
#| in a repository or worktree, which could hold a planted `claude`. A path
#| is used as given. Empty when no absolute folder has the name. Windows:
#| unchanged.
sub start-command(@command, Bool :$windows = $*DISTRO.is-win --> List) is export {
    return @command.List if $windows || !@command || @command[0].contains('/');
    my $abs = on-path(@command[0]) // return ();
    ($abs, |@command[1 .. *]).List
}

sub not-installed(@command, Str $why --> Str) {
    'Claude Code is not installed or not on PATH — install it, '
        ~ "or set TAKO_CLAUDE / --claude=<path> (cannot start {@command.join(' ')}: $why)"
}

sub invoke-once(@command, @args, IO::Path :$cwd!, IO::Path :$stream!,
                Real :$no-progress!, IO::Path :$home, Str :$input, Bool :$stoppable, :%account --> Hash) {
    my %call = lines => [], stderr => '';
    my @start = start-command(@command);
    unless @start {
        %call<spawn-error> = not-installed(@command, 'not in an absolute PATH folder');
        %call<outcome> = outcome-of(%call<lines>);
        return %call;
    }
    my $proc = Proc::Async.new(:w, |@start, |@args);
    my $fh = $stream.open(:a);
    LEAVE { $fh.close if $fh }
    my $key = $stoppable && $home ?? $home.absolute !! Nil;   # in %calls only then
    LEAVE { $calls-lock.protect({ %calls{$key}{$proc.WHICH}:delete }) if $key }
    my $last = now;
    my $tick = min($no-progress / 4, 5);
    try {
        react {
            whenever $proc.stdout.lines -> $line {
                $fh.print("$line\n");
                $fh.flush;
                $last = now;
                my $j = try from-json($line);
                %call<lines>.push: $j if $j ~~ Associative;
                record-usage($j, :$home, account => %account<id>) if $home;
            }
            whenever $proc.stderr -> $chunk { %call<stderr> ~= $chunk }
            whenever $proc.ready {
                # A write that fails (the process ended first) still closes input.
                my $written = $input.defined ?? $proc.write($input.encode).then({ True }) !! Promise.kept;
                whenever $written { $proc.close-stdin }
            }
            my $run = $proc.start(:cwd($cwd), :ENV(claude-env(:%account)));
            $calls-lock.protect({ %calls{$key}{$proc.WHICH} = ($proc, $run) }) if $key;
            whenever $run -> $done {
                %call<exit> = $done.exitcode;
                done;
            }
            whenever Supply.interval($tick) {
                if !%call<no-progress> && now - $last > $no-progress {
                    %call<no-progress> = True;
                    $proc.kill(SIGKILL);
                    done;   # a child process may hold the output open
                }
            }
        }
        CATCH {
            default {
                my $message = .message;   # `without` below sets the topic
                %call<spawn-error> = not-installed(@command, $message) without %call<exit>;
            }
        }
    }
    %call<outcome> = outcome-of(%call<lines>);
    %call
}

# --- A chat: one long-lived process (ADR-011, runner.md §7) --------------------

#| The permission modes a chat can run in. `manual` is Claude Code
#| 2.1.332's name for the default (edits and commands ask); verified
#| 2026-11-26 as a `--permission-mode` choice and with `set_permission_mode`.
our @CHAT-MODES is export = <manual acceptEdits plan>;

#| The arguments of a chat process, the one place they are built:
#| stream-json both ways, partial messages for live text, permission
#| prompts over stdio. `settings` go into the same `--settings` JSON (V14's
#| read rule for a chat in a worktree). `how` is `fresh` (Tako's new session id) or
#| `resume`. No `--json-schema` (it would force a verdict every turn; the user
#| picks it at Done), no `--permission-prompts`, no `--max-turns`. Plans
#| go to `plans-dir`, `<working tree>/.tako/runs/<id>/plans`, not
#| ~/.claude/plans/ (V11); it must lie inside the cwd (V13). The user's MCP servers load
#| (decided 2026-11-26): passed with `--mcp-config` (mcp-config-file).
#| `framework` as for cli-args: the frozen framework's flags, `legacy`
#| when absent.
#| `add-dirs`: the main trees of the run's other projects (api.md §19.4), on
#| every launch and `--resume` (V22: `--resume` does not keep them).
sub chat-args(Str :$session!, Str :$how!, Str :$permission-mode!, :@performer-args,
              Str :$model!, :$effort, :$plugin-dir, Str :$plans-dir!, :$mcp-config, :%settings,
              :%framework, :@add-dirs --> List) is export {
    my %fw = framework-or-legacy(%framework);
    ('-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
     '--include-partial-messages',
     ($how eq 'resume' ?? '--resume' !! '--session-id'), $session,
     '--permission-mode', $permission-mode, '--permission-prompt-tool', 'stdio',
     '--settings', to-json(merge-settings({ plansDirectory => $plans-dir }, %settings, %fw<settings>), :!pretty, :sorted-keys),
     '--setting-sources', 'project,local',
     |(%fw<skills> ?? ('--plugin-dir', ~$plugin-dir) !! ()),
     |(('--append-system-prompt-file', ~$_) with %fw<prompt-file>),
     '--model', $model, |(('--effort', $effort) if $effort.defined),
     '--forward-subagent-text',         # api.md §25.1: on every launch, `--resume` included (V24)
     |mcp-args($mcp-config), |@add-dirs.map({ |('--add-dir', ~$_) }),
     |@performer-args).List
}

# --- Other projects of a chat (api.md §19.4) --------------------------------------

#| The line that opens each inline agent of another project, and that
#| project's section of `append.md`: a subagent runs in the session's cwd
#| (probe 1), so this is how it finds its repository.
sub repo-line(Str $handle, Str $path --> Str) is export {
    "You work in the repository $handle at $path. Your cwd is another repository: use absolute "
    ~ "paths under $path, and run commands as `cd $path && …`. Read {$path.IO.add('CLAUDE.md').Str} first."
}

#| The agents of the other projects (`handle -> path`), for the chat's
#| `--agents` JSON: `<handle>-<name>` per `.claude/agents/*.md` of each,
#| read now, each prompt opened with `repo-line`. Never written to a file.
#| Under their plain names the home copies would win (V21).
sub project-agents(%projects --> Hash) is export {
    my %out;
    for %projects.sort(*.key) -> (:key($handle), :value($path)) {
        my $dir = $path.IO.add('.claude/agents');
        my @files = ((try $dir.dir(test => *.ends-with('.md')).grep(*.f).eager) // ()).sort(*.basename);
        for @files -> $file {
            my $name = $file.basename.subst(/ '.md' $ /, '');
            my %agent = agent-file((try $file.slurp) // next);
            my %inline = description => %agent<description> // $name,
                         prompt => repo-line($handle, $path) ~ "\n\n" ~ %agent<body>;
            %inline<model> = $_ with %agent<model>;
            %inline<tools> = $_ with %agent<tools>;
            %out{"$handle-$name"} = %inline;
        }
    }
    %out
}

#| `args` with the inline agents `extra` added to its one `--agents` JSON
#| (a second `--agents` flag is never given); the performer's own agent
#| wins a name clash.
sub with-agents(@args, %extra --> List) is export {
    return @args.List unless %extra;
    with @args.first('--agents', :k) -> $i {
        my %all = |%extra, |from-json(@args[$i + 1]);
        return (|@args[^$i], '--agents', to-json(%all, :!pretty, :sorted-keys), |@args[$i + 2 .. *]).List;
    }
    (|@args, '--agents', to-json(%extra, :!pretty, :sorted-keys)).List
}

sub mcp-args($file --> List) { $file.defined ?? ('--mcp-config', $file.absolute) !! () }

#| The flags of `legacy` when no framework flags are given (runner.md §7):
#| the plugin, nothing else.
sub framework-or-legacy(%framework --> Hash) {
    %framework ?? %framework !! %( prompt-file => Nil, settings => {}, skills => True )
}

# --- The user's MCP servers (decided 2026-11-26) ---------------------------------

#| The MCP servers of the user's own scopes, which `--setting-sources
#| project,local` leaves out (probe 2026-11-26): `mcpServers` of
#| ~/.claude.json (user scope), then that file's
#| `projects["<repo>"].mcpServers` (local scope) over it. Nothing else of
#| the file is read. A name the repository's `.mcp.json` also defines is
#| left out, so the project's server wins (it loads as before).
sub user-mcp-servers(IO::Path :$home!, IO::Path :$repo! --> Hash) is export {
    my $file = $home.add('.claude.json');
    return {} unless $file.f;
    my $all = try from-json($file.slurp);
    return {} unless $all ~~ Associative;
    my %servers;
    %servers{.key} = .value for ($all<mcpServers> ~~ Associative ?? $all<mcpServers> !! {}).pairs;
    my $projects = $all<projects> ~~ Associative ?? $all<projects> !! {};
    for ($repo.absolute, (try $repo.resolve.absolute) // ()).unique -> $path {
        my $p = $projects{$path};
        next unless $p ~~ Associative && $p<mcpServers> ~~ Associative;
        %servers{.key} = .value for $p<mcpServers>.pairs;
    }
    my $project = try from-json($repo.add('.mcp.json').slurp);
    if $project ~~ Associative && $project<mcpServers> ~~ Associative {
        %servers{$_}:delete for $project<mcpServers>.keys;
    }
    %servers
}

#| Writes `{"mcpServers": …}` for one process to a file only the user can
#| read (0600), outside the repository: ~/.tako/tmp/tako-mcp-<pid>-<name>.json.
#| Nil when there are no servers: no flag then. The caller deletes it when
#| the process ends; `remove-mcp-leftovers` deletes those of dead Takos.
sub mcp-config-file(%servers, Str :$name!, IO::Path :$home = $*HOME --> IO::Path) is export {
    return Nil unless %servers;
    my $dir = $home.add('.tako/tmp');
    $dir.mkdir;
    my $file = $dir.add("tako-mcp-{$*PID}-{$name.subst(/<-[a..zA..Z0..9._-]>/, '-', :g)}-{(^1_000_000).pick}.json");
    my $fh = $file.open(:x);       # a new file only, never one planted under that name
    $file.chmod(0o600);            # before a byte is written
    $fh.print(to-json({ mcpServers => %servers }, :!pretty, :sorted-keys));
    $fh.close;
    $file
}

#| Deletes the MCP files a Tako left behind when it crashed: those whose
#| process is gone (on Windows, every one of another process).
sub remove-mcp-leftovers(IO::Path :$home = $*HOME --> Int) is export {
    my $n = 0;
    my $dir = $home.add('.tako/tmp');
    return 0 unless $dir.d;
    for $dir.dir(test => /^ 'tako-mcp-' \d+ '-' .* '.json' $/) -> $f {
        my $pid = +($f.basename ~~ /^ 'tako-mcp-' (\d+)/)[0];
        next if $pid == $*PID;
        my $alive = !$*DISTRO.is-win && (try run(tool-path('kill'), '-0', ~$pid, :err).exitcode == 0);
        next if $alive;
        $n++ if try { $f.unlink; True };
    }
    $n
}

my constant IMAGE-TYPES = <image/png image/jpeg image/gif image/webp>;

#| The media type of an attachment, from its file name (api.md §10.2).
sub attachment-type(Str $name --> Str) is export {
    given $name.IO.extension.lc {
        when 'png'          { 'image/png' }
        when 'jpg' | 'jpeg' { 'image/jpeg' }
        when 'gif'          { 'image/gif' }
        when 'webp'         { 'image/webp' }
        when 'pdf'          { 'application/pdf' }
        default             { Str }
    }
}

#| One `user` line: an image block per image, a document block per PDF,
#| then the text, with one line per other file naming its path (Claude
#| reads it). `files` are IO::Paths of saved attachments.
sub user-line(Str $text, @files --> Str) is export {
    my (@content, @paths);
    for @files -> IO::Path $f {
        my $type = attachment-type($f.basename) // '';
        if $type eq any(IMAGE-TYPES) | 'application/pdf' {
            @content.push: %( type => $type eq 'application/pdf' ?? 'document' !! 'image',
                              source => { type => 'base64', media_type => $type,
                                          data => encode-base64($f.slurp(:bin)) } );
        }
        else { @paths.push: $f.absolute }
    }
    my $t = $text // '';
    $t ~= ($t.chars ?? "\n\n" !! '') ~ @paths.map({ "Attached file: $_" }).join("\n") if @paths;
    @content.push: %( type => 'text', text => $t ) if $t.chars || !@content;
    to-json({ type => 'user', message => { role => 'user', content => @content } }, :!pretty)
}

#| The answer to a `can_use_tool` request (verified 2026-11-26). An allow
#| with `updated-input` replaces the tool's input: for `AskUserQuestion`
#| the input plus `answers` (runner.md V19).
sub permission-line(Str $request, Bool $allow, Str $message?, :%updated-input --> Str) is export {
    my %r = behavior => $allow ?? 'allow' !! 'deny';
    %r<message> = $message // 'The user denied this in Tako.' unless $allow;
    %r<updatedInput> = %updated-input if $allow && %updated-input;
    to-json({ type => 'control_response',
              response => { subtype => 'success', request_id => $request, response => %r } }, :!pretty)
}

# --- AskUserQuestion (api.md §10.7, runner.md V19) -----------------------------

#| True when a `can_use_tool` request asks the user: the tool
#| `AskUserQuestion`, or any request marked `requires_user_interaction`.
#| Such a request is never allowed by an "Always" answer.
sub asks-user(%request --> Bool) is export {
    (%request<tool_name> // '') eq 'AskUserQuestion' || so %request<requires_user_interaction>
}

#| The question texts of an `AskUserQuestion` input, in order.
sub question-texts($input --> List) is export {
    my $qs = $input ~~ Associative ?? $input<questions> !! Nil;
    ($qs ~~ Positional ?? $qs.list !! ()).grep(Associative).map(*<question>).grep(Str).List
}

#| Why ANSWERS (E5's `answers`) cannot answer the questions of INPUT, or
#| Nil: an object of at least one question text to a label, or to a list
#| of labels. A question left out is allowed (api.md §10.7).
sub answers-problem($input, $answers --> Str) is export {
    my $how = 'answers must map each question to the chosen label, like {"Which agent set?": "Full set"}.';
    return "This question needs answers: $how" unless $answers ~~ Associative && $answers.elems;
    my $known = question-texts($input).Set;
    for $answers.pairs -> $p {
        return "\"{$p.key}\" is not one of the questions." unless $p.key ∈ $known;
        my $v = $p.value;
        return "The answer to \"{$p.key}\" must be a text or a list of texts."
            unless $v ~~ Str || ($v ~~ Positional && $v.elems && $v.all ~~ Str);
    }
    Nil
}

#| The `updatedInput` of an allowed `AskUserQuestion`: INPUT plus
#| `answers`. A list of labels becomes one text joined by `, `, unless a
#| label itself holds `, `: then it stays a list (measured, V19). A text
#| ("Other", or labels already joined) is sent as it is.
sub answered-input(%input, %answers --> Hash) is export {
    my %a = %answers.map({
        .key => .value ~~ Positional
            ?? (.value.first(*.contains(', ')) ?? .value.Array !! .value.join(', '))
            !! .value
    });
    %( |%input, answers => %a )
}

#| A process with its input kept open. Every stdout line goes to the
#| stream file first; then `result` lines, `control_request`s and the end
#| of the process (`{type => 'exit', exit, stderr}`) go to `events`, in
#| order. Answers to Tako's own control requests are matched by id. With
#| `home`, each usage reading goes to `<home>/.tako/usage.json`.
class Chat is export {
    has @.command is required;
    has @.args is required;
    has IO::Path $.cwd is required;
    has IO::Path $.stream is required;
    has Str $.mode is rw;           #= the permission mode the process runs in now
    has Str $.model;                #= its `--model` (api.md §24.4)
    has $.effort;                   #= its `--effort`, Nil for none
    has Str $.how;                  #= fresh or resume
    has Str $.first-line is rw;     #= the message this process was started for
    has $.mcp-file;                 #= the --mcp-config file, deleted when the process ends
    has IO::Path $.home;            #= where ~/.tako lives (usage.json); none: not recorded
    has %.account;                  #= `{id, dir}`: its environment and its usage files (api.md §45.3); none: default
    has Channel $.events = Channel.new;
    has Promise $.ended;
    has Instant $.last = now;       #= when the last stdout line arrived
    has Bool $.inited = False;      #= a `system/init` line was seen
    has $!proc;
    has $!stderr = '';
    has %!pending;                  # control request id -> vow
    has Lock $!lock = Lock.new;
    has Int $!n = 0;

    #| Starts the process. Returns '' or why it could not start.
    method start(--> Str) {
        my $why = self!start-once(@!command);
        if $why && windows-fallback(@!command) -> @cmd { $why = self!start-once(@cmd) }
        $why
    }

    method !start-once(@cmd --> Str) {
        my @start = start-command(@cmd);
        return "cannot start {@cmd.join(' ')}: not in an absolute PATH folder" unless @start;
        my $proc = Proc::Async.new(:w, |@start, |@!args);
        my $ended = Promise.new;
        my $vow = $ended.vow;
        my $ready = Promise.new;
        my $fh = $!stream.open(:a);
        start {
            my $exit;
            try {
                react {
                    whenever $proc.stdout.lines -> $line {
                        $fh.print("$line\n");
                        $fh.flush;
                        $!last = now;
                        my $j = try from-json($line);
                        self!seen($j) if $j ~~ Associative;
                    }
                    whenever $proc.stderr -> $chunk { $!stderr ~= $chunk }
                    whenever $proc.ready { $ready.keep(True) unless $ready }
                    whenever $proc.start(:cwd($!cwd), :ENV(claude-env(:%!account))) -> $done { $exit = $done.exitcode; done }
                }
                CATCH { default { $ready.keep(.message) unless $ready } }
            }
            $fh.close;
            try $!mcp-file.unlink if $!mcp-file && $ready.result === True;   # else a retry needs it
            $!events.send: %( type => 'exit', exit => $exit, stderr => $!stderr ) if $ready.result === True;
            $vow.keep($exit);
        }
        my $r = await $ready;
        return "cannot start {@cmd.join(' ')}: $r" unless $r === True;
        $!proc = $proc;
        $!ended = $ended;
        ''
    }

    method !seen(%j) {
        given %j<type> // '' {
            when 'control_response' {
                my $id = %j<response><request_id> // '';
                with $!lock.protect({ %!pending{$id}:delete }) { .keep(%j<response>) }
            }
            when 'control_request' | 'result' { $!events.send(%j) }
            when 'system' { $!inited = True if (%j<subtype> // '') eq 'init' }
            when 'rate_limit_event' { record-usage(%j, :$!home, account => %!account<id>) if $!home }
        }
    }

    method alive(--> Bool) { $!ended.defined && !$!ended }   # a Promise is True once it is kept

    method stderr(--> Str) { $!stderr }

    #| Writes one line to the process; False when it is gone.
    method send(Str $line --> Bool) {
        return False unless self.alive;
        my $p = $!lock.protect({ $!proc.print("$line\n") });
        so try { await $p; True }
    }

    #| Sends a control request and waits for its answer: the response
    #| (`subtype` success or error), or Nil after `timeout` seconds.
    method control(%request, Real :$timeout = 10) {
        my $id = "tako-{++$!n}";
        my $answer = Promise.new;
        $!lock.protect({ %!pending{$id} = $answer.vow });
        return Nil unless self.send(to-json({ type => 'control_request', request_id => $id,
                                              request => %request }, :!pretty));
        await Promise.anyof($answer, Promise.in($timeout), $!ended);
        $answer ?? $answer.result !! Nil
    }

    #| Sends Claude's interrupt without waiting for its answer.
    method interrupt(--> Bool) {
        self.send(to-json({ type => 'control_request', request_id => "tako-int-{++$!n}",
                            request => { subtype => 'interrupt' } }, :!pretty))
    }

    #| Closes the input, so the process ends; kills it after `wait` seconds.
    method close(Real :$wait = 10) {
        return without $!proc;
        try $!proc.close-stdin;
        await Promise.anyof($!ended, Promise.in($wait));
        self.kill unless $!ended;
    }

    #| Ends the process and waits (up to five seconds) until it is gone.
    method kill() {
        return without $!proc;
        try $!proc.kill(SIGTERM) unless $!ended;
        await Promise.anyof($!ended, Promise.in(5));
        try $!proc.kill(SIGKILL) unless $!ended;
    }
}
