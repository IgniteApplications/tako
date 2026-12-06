#!/usr/bin/env raku
# A stand-in for `claude` in tests: replays recorded stream lines.
#
#   TAKO_FAKE_SCENARIO  a JSON file: {"calls": [CALL, ...]}
#   TAKO_FAKE_LOG       a file; each call appends its argument list as JSON
#
# The Nth call replays the Nth CALL (the last one repeats). A CALL has:
#   lines   stream lines: objects are written as JSON, strings as they are;
#           "SESSION" anywhere is replaced by the session id in the args
#   stderr  text for stderr
#   exit    exit code (default 0)
#   sleep   seconds to wait before ending (after the lines)
#   write   {"path": "content"} files written in the working directory
#   stdin   true: reads all of stdin first and writes it to TAKO_FAKE_LOG.stdin
#           (a one-shot call with its input on stdin, api.md §29.9)
#   on-term a file; on SIGTERM its content is copied to TAKO_FAKE_LOG.term
#           (what was on disk when the process was ended)
#   chat    a chat process (stdin kept open): a list of TURNS, one per user
#           line on stdin (after the last, a turn just says "ok"). Every
#           stdin line is appended to TAKO_FAKE_LOG.stdin. A TURN is a list
#           of steps; it begins with an init line and ends with a result
#           whose total_cost_usd counts up (cost-base, plus each turn's
#           `cost`, default 0.01). Steps:
#             {"say": TEXT}          a text_delta stream_event, then the text
#             {"tool": NAME, "input": {...}, "files": {...}}
#                                    a can_use_tool control_request; waits for
#                                    its control_response; on allow writes the
#                                    files, on deny records a denial
#                                    with "agent_id": asked from inside that
#                                    subagent (the tool_use line is tagged
#                                    parent_tool_use_id and agent_id, the
#                                    request carries agent_id, api.md §25.4)
#             {"tools": [TOOL, ...]} several tool steps asked at once (two
#                                    subagents): every request first, then
#                                    the answers in any order
#             {"until-interrupt": true}  works until Tako's interrupt arrives
#             {"write": {...}}       files written in the working directory
#             {"die": CODE}          exits at once, without a result
#             {"line": {...}}        one stream line as it is (a rate_limit_event)
#             {"agent": AGENT}       a subagent call (api.md §25, §34.3): the
#                                    Agent tool_use, task_started (spawn_depth,
#                                    parent_task_id when nested), its text,
#                                    its own calls, task_notification and the
#                                    tool_result. AGENT: {"type", "id", "job",
#                                    "say", "agents": [AGENT, ...]}; ids are
#                                    "tu-agent-<id>" for the call
#           Interrupt gives a result with subtype error_during_execution.
#           set_permission_mode is answered (an error when the call has
#           "refuse-mode"). End of input ends the process.
#   cost-base  the session's total cost before this process (chats)
#   unknown-model  a model name: a chat started with that `--model` ends
#           every turn with an error result naming `unrecognized_model`, at
#           no cost, as Claude Code 2.1.332 does (model-effort probe)
#
# A chat's assistant lines carry `message.model`: the `--model` given, an
# alias as its full id (`opus` is `claude-opus-5-5`), and
# `parent_tool_use_id: null` (the main thread).
#
# Each call appends {"background": CLAUDE_CODE_DISABLE_BACKGROUND_TASKS or null,
# "path": whether PATH is set} to TAKO_FAKE_LOG.env (its environment).
# A tool step for AskUserQuestion carries requires_user_interaction.
#
# With --mcp-config, the file's content and mode are appended to
# TAKO_FAKE_LOG.mcp as {"content", "mode"} (it must exist while we run).
#
# `-p /usage` (E35's free read, api.md §31.1) never takes a CALL: its
# arguments go to TAKO_FAKE_LOG.usage, and it replays the stream file
# TAKO_FAKE_USAGE (a recorded reply, web/fixtures/usage-report.jsonl) line by
# line. Without TAKO_FAKE_USAGE it answers as a Claude Code without
# `usage_report` (an init and a result at no cost), so E35 falls back.
#
# Accounts (api.md §45.13): every call appends its CLAUDE_CONFIG_DIR (or
# null when unset) to TAKO_FAKE_LOG.config as {"args", "config_dir"}.
# `auth status --json` never takes a CALL: it prints the file
# `fake-auth.json` of its config folder (CLAUDE_CONFIG_DIR, else
# $HOME/.claude) as it is, or a logged-out reply naming that folder. No
# keychain, no login file is ever read.
use JSON::Fast;

my @args = @*ARGS;
"{%*ENV<TAKO_FAKE_LOG>}.config".IO.spurt(to-json({ args => @args, config_dir => %*ENV<CLAUDE_CONFIG_DIR> // Any },
                                                 :!pretty) ~ "\n", :append) if %*ENV<TAKO_FAKE_LOG>;
if @args.elems >= 2 && @args[0] eq 'auth' && @args[1] eq 'status' {
    my $dir = %*ENV<CLAUDE_CONFIG_DIR> // "{%*ENV<HOME>}/.claude";
    my $reply = "$dir/fake-auth.json".IO;
    if $reply.f { print $reply.slurp }
    else { put to-json({ loggedIn => False, authMethod => 'none', configDirectory => $dir }, :!pretty) }
    exit 0;
}
if @args.elems >= 2 && @args[0] eq '-p' && @args[1] eq '/usage' {
    "{%*ENV<TAKO_FAKE_LOG>}.usage".IO.spurt(to-json(@args, :!pretty) ~ "\n", :append) if %*ENV<TAKO_FAKE_LOG>;
    with %*ENV<TAKO_FAKE_USAGE> -> $f { put $_ for $f.IO.lines }
    else {
        put to-json(%( type => 'system', subtype => 'init', session_id => 'no-session' ), :!pretty);
        put to-json(%( type => 'result', subtype => 'success', is_error => False, total_cost_usd => 0,
                       num_turns => 0, result => 'Unknown command: /usage' ), :!pretty);
    }
    exit 0;
}
my $log = %*ENV<TAKO_FAKE_LOG>.IO;
my $n = $log.e ?? $log.lines.elems !! 0;
$log.spurt(to-json(@args, :!pretty) ~ "\n", :append);

my $background = %*ENV<CLAUDE_CODE_DISABLE_BACKGROUND_TASKS>;
"$log.env".IO.spurt(to-json(%( background => $background.defined ?? ~$background !! Any,
                               path => so %*ENV<PATH> ), :!pretty) ~ "\n", :append);

my @calls = from-json(%*ENV<TAKO_FAKE_SCENARIO>.IO.slurp)<calls>.list;
my %call = @calls[min($n, @calls.end)];

my $at = @args.first({ $_ eq '--session-id' | '--resume' }, :k);
my $session = $at.defined ?? @args[$at + 1] !! 'no-session';

with @args.first('--mcp-config', :k) -> $i {
    my $f = @args[$i + 1].IO;
    "$log.mcp".IO.spurt(to-json({ content => $f.slurp, mode => $f.mode.Str }, :!pretty) ~ "\n", :append);
}

chat(%call, $session) if %call<chat>:exists;
"$log.stdin".IO.spurt($*IN.slurp) if %call<stdin>;

with %call<on-term> -> $file {
    signal(SIGTERM).tap({ "$log.term".IO.spurt($file.IO.slurp); exit 143 });
}
for (%call<write> // {}).kv -> $path, $content {
    $path.IO.parent.mkdir;
    $path.IO.spurt($content);
}
for (%call<lines> // []).list -> $line {
    my $text = $line ~~ Str ?? $line !! to-json($line, :!pretty);
    put $text.subst('SESSION', $session, :g);
}
$*OUT.flush;
$*ERR.print(%call<stderr>) if %call<stderr>;
sleep %call<sleep> if %call<sleep>;
exit %call<exit> // 0;

sub chat(%call, $session) {
    $*OUT.out-buffer = False;
    my $stdin = "$log.stdin".IO;
    my @turns = %call<chat>.list;
    my $total = %call<cost-base> // 0;
    my $t = 0;
    my $k = 0;
    my sub out($j) { put to-json($j, :!pretty) }
    my $model = do with @*ARGS.first('--model', :k) { @*ARGS[$_ + 1] } else { 'default' };
    my $real = $model ∈ <opus sonnet haiku> ?? "claude-$model-5-5" !! $model;
    my $unknown = %call<unknown-model>.defined && $model eq %call<unknown-model>;
    my sub said(Str $text) {
        out %( type => 'assistant', parent_tool_use_id => Any,
               message => { model => $real, content => [{ type => 'text', :$text },] } );
    }
    my sub read-line() {
        my $line = $*IN.get // exit 0;
        $stdin.spurt("$line\n", :append);
        from-json($line)
    }
    my sub answer-control(%j --> Bool) {     # True for an interrupt
        my $req = %j<request>;
        given $req<subtype> {
            when 'interrupt' {
                out %( type => 'control_response',
                      response => { subtype => 'success', request_id => %j<request_id>, response => { still_queued => [] } } );
                return True;
            }
            when 'set_permission_mode' {
                out %call<refuse-mode>
                    ?? %( type => 'control_response', response => { subtype => 'error', request_id => %j<request_id>, error => 'no' } )
                    !! %( type => 'control_response', response => { subtype => 'success', request_id => %j<request_id>,
                                                                   response => { mode => $req<mode> } } );
            }
        }
        False
    }
    # One subagent call and the calls it makes itself, depth first.
    my sub agent-call(%a, $parent, Int $depth) {
        my $id = %a<id> // "agent{++$k}";
        my $call = "tu-agent-$id";
        my %tag = $parent.defined ?? (parent_tool_use_id => "tu-agent-$parent", agent_id => $parent)
                                  !! (parent_tool_use_id => Any);
        out %( type => 'assistant', |%tag, message => { model => $real, content => [{ type => 'tool_use', id => $call, name => 'Agent',
               input => { subagent_type => %a<type>, description => %a<job> // 'A job', prompt => %a<job> // 'A job' } },] } );
        out %( type => 'system', subtype => 'task_started', task_id => $id, tool_use_id => $call,
               description => %a<job> // 'A job', subagent_type => %a<type>, is_backgrounded => False,
               spawn_depth => $depth, |(parent_task_id => $parent if $parent.defined), task_type => 'local_agent',
               prompt => %a<job> // 'A job' );
        with %a<say> -> $text {
            out %( type => 'assistant', parent_tool_use_id => $call, agent_id => $id, subagent_type => %a<type>,
                   message => { model => $real, content => [{ type => 'text', :$text },] } );
        }
        agent-call($_, $id, $depth + 1) for (%a<agents> // []).list;
        out %( type => 'system', subtype => 'task_notification', task_id => $id, tool_use_id => $call,
               status => 'completed', summary => %a<say> // 'done',
               usage => { total_tokens => 1000, tool_uses => 0, duration_ms => 100 } );
        out %( type => 'user', |%tag, message => { content => [{ type => 'tool_result', tool_use_id => $call,
                                                                 content => [{ type => 'text', text => %a<say> // 'done' },] },] } );
    }
    loop {
        my %j = read-line();
        if %j<type> eq 'control_request' { answer-control(%j); next }
        next unless %j<type> eq 'user';
        my @steps = $t < @turns ?? @turns[$t].list !! ({ say => 'ok' },);
        $t++;
        out %( type => 'system', subtype => 'init', session_id => $session, tools => <Read Bash>, model => $real );
        if $unknown {
            out %( type => 'result', subtype => 'error_during_execution', is_error => True,
                   total_cost_usd => $total, session_id => $session, permission_denials => [],
                   errors => ["[claude-code:unrecognized_model] \{\"model\":\"$model\",\"query_source\":\"sdk\"\}"],
                   usage => { input_tokens => 0, output_tokens => 0 } );
            next;
        }
        my ($interrupted, @denials, $cost) = False;
        STEP: for @steps -> %s {
            $cost = %s<cost> if %s<cost>:exists;
            with %s<say> -> $said {
                out %( type => 'stream_event', event => { type => 'content_block_delta', index => 0,
                                                         delta => { type => 'text_delta', text => $said } } );
                said($said);
            }
            with %s<write> { for .kv -> $path, $c { $path.IO.parent.mkdir; $path.IO.spurt($c) } }
            with %s<die> { exit $_ }
            with %s<line> { out $_ }
            with %s<agent> { agent-call($_, Any, 1) }
            if %s<until-interrupt> {
                loop {
                    my %r = read-line();
                    if %r<type> eq 'control_request' && answer-control(%r) { $interrupted = True; last STEP }
                }
            }
            my @asked = %s<tool>:exists ?? (%s,) !! (%s<tools> // ()).list;
            if @asked {
                my %open;       # request id -> [step, k]
                for @asked -> %t {
                    my $tool = %t<tool>;
                    my $id = "req-{++$k}";
                    my %input = (%t<input> // {}).Hash;
                    my %tag = %t<agent_id> ?? (parent_tool_use_id => %t<parent> // "tu-agent-{%t<agent_id>}", agent_id => %t<agent_id>) !! ();
                    out %( type => 'assistant', |%tag, message => { content => [{ type => 'tool_use', id => "tu-$k", name => $tool, input => %input },] } );
                    out %( type => 'control_request', request_id => $id,
                          request => %( subtype => 'can_use_tool', tool_name => $tool, input => %input,
                                        description => %input<description> // "Use $tool", tool_use_id => "tu-$k",
                                        |(agent_id => %t<agent_id> if %t<agent_id>),
                                        |(requires_user_interaction => True if $tool eq 'AskUserQuestion') ) );
                    %open{$id} = [%t, $k];
                }
                while %open {
                    my %r = read-line();
                    if %r<type> eq 'control_request' {
                        if answer-control(%r) { $interrupted = True; last STEP }
                        next;
                    }
                    next unless %r<type> eq 'control_response' && (%open{%r<response><request_id>}:exists);
                    my ($t, $n) = |(%open{%r<response><request_id>}:delete);
                    my %a = %r<response><response>;
                    if %a<behavior> eq 'allow' {
                        for ($t<files> // {}).kv -> $path, $c { $path.IO.parent.mkdir; $path.IO.spurt($c) }
                        out %( type => 'user', message => { content => [{ type => 'tool_result', tool_use_id => "tu-$n", content => 'ok' },] } );
                    }
                    else {
                        @denials.push: { tool_name => $t<tool>, tool_use_id => "tu-$n", tool_input => ($t<input> // {}) };
                        out %( type => 'user', message => { content => [{ type => 'tool_result', tool_use_id => "tu-$n",
                                                                         is_error => True, content => %a<message> },] } );
                    }
                }
            }
        }
        $total += $cost // 0.01;
        out %( type => 'result', subtype => $interrupted ?? 'error_during_execution' !! 'success',
              is_error => $interrupted, total_cost_usd => $total, session_id => $session,
              permission_denials => @denials, usage => { input_tokens => 10, output_tokens => 3 },
              result => 'turn done' );
    }
}
