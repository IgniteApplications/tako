// The canvas's child lines (api.md §25.7): each started stage's subagents, from E12 `?only=subagents`. Live only while
// the stage's execution runs; read once, one request at a time in block order, when it does not. A stage whose panel is
// open hands over the panel's own E12 messages instead: one stream per stage, never two.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Graph, LiveMessage, TakoEvent } from './contract';
import type { Source } from './data';
import type { RunView } from './fold';
import { liveReopens, shownExec } from './graph';
import { leafBlocks } from './StageStrip';
import { execState, subagentsOf, type SubagentCard } from './subagents';

/** What the canvas draws under each stage: its subagents for the stage's current execution, in start order. */
export type StageChildren = ReadonlyMap<string, SubagentCard[]>;

interface Held { exec: number; messages: LiveMessage[]; last: number }

/** The stages with a stream file now, and their current execution: a pending or skipped one (a new loop round) has
 *  none, nor has an imported run. */
export function streamedStages(graph: Graph | null, run: RunView | null, events: readonly TakoEvent[]): { id: string; exec: number }[] {
  if (!graph || !run || events.some((e) => e.type === 'run-started' && e.imported !== undefined)) return [];
  return leafBlocks(graph.blocks).flatMap((b) => {
    const status = run.blocks.get(b.id)?.status;
    if (b.kind !== 'stage' || status === undefined || status === 'pending' || status === 'skipped') return [];
    const exec = shownExec(b.id, events);
    return exec === null ? [] : [{ id: b.id, exec }];
  });
}

export function useSubagentLines({ source, runId, graph, run, events, panel, enabled, full = null, again }: {
  source: Source | null; runId: string | null; graph: Graph | null; run: RunView | null; events: readonly TakoEvent[];
  /** The stage whose view is open, and its execution: its messages come from the view (`fromPanel`). */
  panel: { block: string; exec: number } | null;
  /** The canvas is shown: only then does it read. */
  enabled: boolean;
  /** The stage whose whole E12 the canvas needs, not only its subagents: a conducted run's `conductor`, whose main
   *  thread's `Bash` parts are its `run` blocks (api.md §34.6). */
  full?: string | null;
  /** Bumped when Tako is back after it was stopped (api.md §37.5): the live streams open again. */
  again: number;
}) {
  const held = useRef(new Map<string, Held>());
  const [version, setVersion] = useState(0);
  const bump = useCallback(() => setVersion((v) => v + 1), []);

  // Another run: nothing held is its.
  useEffect(() => {
    held.current = new Map();
    bump();
  }, [runId, bump]);

  const stages = useMemo(() => streamedStages(graph, run, events), [graph, run, events]);
  const states = useMemo(() => new Map(stages.map((s) => [s.id, execState(events, s.id, s.exec)])), [stages, events]);

  const take = useCallback((block: string, exec: number, m: LiveMessage) => {
    const h = held.current.get(block);
    const mine = h && h.exec === exec ? h : { exec, messages: [], last: 0 };
    if (m.id <= mine.last) return;
    held.current.set(block, { ...mine, messages: [...mine.messages, m], last: m.id });
    bump();
  }, [bump]);

  const panelBlock = panel?.block ?? null;
  // Live: every running stage but the open one; opened again after each turn's start or end, after the last id held.
  const live = enabled && source && runId
    ? stages.filter((s) => s.id !== panelBlock && states.get(s.id)?.working).map((s) => `${s.id}\u0000${s.exec}\u0000${liveReopens(s.id, s.exec, events)}`)
    : [];
  const liveKey = live.join('\u0001');
  useEffect(() => {
    if (!source || !runId || liveKey === '') return;
    const stops = liveKey.split('\u0001').map((k) => {
      const [block, execText] = k.split('\u0000');
      const exec = Number(execText);
      const h = held.current.get(block);
      const read = block === full ? source.liveText : source.liveSubagents;
      return read(runId, block, exec, h && h.exec === exec ? h.last : 0, (m) => take(block, exec, m));
    });
    return () => stops.forEach((stop) => stop());
    // `again`: Tako is back; a stream the browser gave up on opens again after the last id held.
  }, [source, runId, liveKey, take, full, again]);

  // Read once: the next stage that does not run and has nothing held, in block order; one request at a time.
  const next = enabled && source && runId
    ? stages.find((s) => s.id !== panelBlock && !states.get(s.id)?.working && !(held.current.get(s.id)?.exec === s.exec))
    : undefined;
  const nextKey = next ? `${next.id}\u0000${next.exec}` : '';
  useEffect(() => {
    if (!source || !runId || nextKey === '') return;
    const [block, execText] = nextKey.split('\u0000');
    const exec = Number(execText);
    let current = true;
    const keep = (messages: LiveMessage[]) => {
      if (!current) return;
      held.current.set(block, { exec, messages, last: messages.at(-1)?.id ?? 0 });
      bump();
    };
    (block === full ? source.readText(runId, block, exec) : source.readSubagents(runId, block, exec)).then(keep, () => keep([]));
    return () => {
      current = false;
    };
  }, [source, runId, nextKey, bump, full]);

  /** The open view's messages, each time they change; its first, empty, call keeps what is held until they come. */
  const fromPanel = useCallback((block: string, exec: number, messages: readonly LiveMessage[]) => {
    if (messages.length === 0) return;
    held.current.set(block, { exec, messages: [...messages], last: messages.at(-1)?.id ?? 0 });
    bump();
  }, [bump]);

  const children = useMemo((): StageChildren => {
    const out = new Map<string, SubagentCard[]>();
    for (const s of stages) {
      const h = held.current.get(s.id);
      const state = states.get(s.id);
      if (!h || h.exec !== s.exec || !state) continue;
      const cards = subagentsOf(h.messages, state);
      if (cards.length > 0) out.set(s.id, cards);
    }
    return out;
  }, [stages, states, version]); // `version` stands for what `held` holds

  /** A child line clicked: the card the stage's view scrolls to (null: the first). */
  const [showCard, setShowCard] = useState<{ block: string; subagent: string | null; at: number } | null>(null);
  const show = useCallback((block: string, subagent: string | null) => setShowCard({ block, subagent, at: Date.now() }), []);
  // Another stage's view, or none: the card shown is forgotten, so opening the stage again starts at its newest line.
  useEffect(() => {
    if (showCard !== null && showCard.block !== panelBlock) setShowCard(null);
  }, [showCard, panelBlock]);

  /** What is held for `full`: its whole E12, every message (api.md §34.6). */
  const fullMessages = useMemo((): readonly LiveMessage[] => {
    if (full === null) return [];
    const s = stages.find((x) => x.id === full);
    const h = held.current.get(full);
    return s && h && h.exec === s.exec ? h.messages : [];
  }, [full, stages, version]); // `version` stands for what `held` holds

  return { children, fromPanel, showCard, show, fullMessages };
}
