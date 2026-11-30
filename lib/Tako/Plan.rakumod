use Tako::State;

#| What the runner does next, as a pure function of the graph and the
#| folded state. The runner asks, writes the event(s), acts, and asks again;
#| because the answer comes only from the log, a restarted runner continues
#| exactly where the log stops.
#|
#| Actions (`do`):
#|   start        a pending block whose turn has come
#|   skip         a pending block whose `when` is false
#|   answer       a waiting block the human has answered (`answer`, `wait`)
#|   interrupted  a block the log shows running with no process of ours
#|   loop-round   a loop whose `until` fails with rounds left (`round`, `verdict`)
#|   loop-limit   a loop whose `until` fails at `max`
#|   stop         a gate was rejected and no loop around it tests it (R1)
#|   finish       every block is done or skipped: write `run-finished`
#|   wait         nothing to do until the human acts (or the run is paused)
#|   none         the run is ready, finished or stopped
#|
#| `parallel` is walked in order, one block at a time, in this slice.
unit module Tako::Plan;

sub next-action(%graph, %state --> Hash) is export {
    return { do => 'none' } if %state<run> eq any <ready finished stopped>;
    return { do => 'wait' } if %state<run> eq 'paused';
    my %a = walk(%graph<blocks> // [], %state) // { do => 'finish' };
    # A chat on "your turn" blocks no answer of its run (api.md §10.3): an
    # E16 chat can wait before a block that waits too. An answered wait
    # behind it is acted on; nothing behind it starts.
    if %a<do> eq 'wait' && %a<block> {
        with %state<blocks>.keys.sort.first({ %state<blocks>{$_}<wait> && %state<blocks>{$_}<answer> }) {
            return answered($_, %state<blocks>{$_});
        }
    }
    %a
}

#| `tested`: the blocks the `until` of the loops around these nodes test.
sub walk(@nodes, %state, @tested = ()) {
    for @nodes -> %node {
        my $id = %node<id>;
        my $b  = %state<blocks>{$id};
        given %node<kind> {
            when 'loop' {
                next if $b<state> eq 'skipped';
                next if $b<finished> && $b<state> eq 'done';    # accepted at the limit
                if $b<wait> {
                    return answered($id, $b);
                }
                with walk(%node<children> // [], %state, (|@tested, %node<until><block>)) { return $_ }
                next if test-holds(%state, %node<until>);
                my $round = $b<round> // 1;
                return $round < %node<max>
                    ?? { do => 'loop-round', block => $id, round => $round + 1,
                         verdict => verdict-of(%state, %node<until><block>) }
                    !! { do => 'loop-limit', block => $id, :$round };
            }
            when 'parallel' | 'use' {
                next if $b<state> eq 'skipped';
                with walk(%node<children> // [], %state, @tested) { return $_ }
            }
            default {
                given $b<state> {
                    when 'done' {
                        # Decided by the log, not by the answer, so a crash
                        # between `block-finished` and `run-stopped` still stops.
                        if %node<kind> eq 'gate' && ($b<finished><verdict> // '') eq 'rejected'
                           && $id ∉ @tested {
                            return { do => 'stop', block => $id, reason => 'gate rejected' };
                        }
                        next;
                    }
                    when 'skipped' { next }
                    when 'waiting' { return answered($id, $b) }
                    when 'running' { return { do => 'interrupted', block => $id } }
                    when 'pending' {
                        if %node<when> && !test-holds(%state, %node<when>) {
                            return { do => 'skip', block => $id, reason => 'when' };
                        }
                        return { do => 'start', block => $id };
                    }
                }
            }
        }
    }
    Nil
}

sub answered(Str $id, $b --> Hash) {
    $b<answer>
        ?? { do => 'answer', block => $id, answer => $b<answer>, wait => $b<wait> }
        !! { do => 'wait', block => $id }
}
