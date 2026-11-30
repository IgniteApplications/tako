// The quick actions over the selected card (api.md §21.6), the "Repeat until…" form, and a loop's panel. Thin: what each
// action sends comes from builderRules.ts.
import { useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { Block, EditOp, Graph, LoopBlock, Test } from './contract';
import { findBlock } from './graph';
import {
  anchorOf, duplicateName, editableBlock, feedbackStage, firstValue, removeOps, repeatChoices, repeatOps, stepOp, wrapRange, type Anchor, type RepeatChoice,
} from './builderRules';
import styles from './Builder.module.css';

export interface CardBarProps {
  graph: Graph;
  /** The selected cards: one, or two or more picked with Shift-click. */
  ids: readonly string[];
  /** What Change agent offers, as a stage names them. */
  agents: readonly string[];
  /** A stage's declared verdicts (E25), [] for none. */
  verdictsOf: (stage: Block) => string[];
  /** One gesture, one E28 call. `follow`: the block to select in the answer (a new or renumbered loop, api.md §21.1). */
  onEdit: (ops: EditOp[], follow?: Anchor) => void;
}

/** What Unwrap says on hover: it is not Delete, which sits next to it. */
export const unwrapTitle = (kind: 'loop' | 'parallel') => `Removes the ${kind}; its steps stay.`;

/** Unwrap (`unwrap`, api.md §21.1): the loop or parallel goes, its steps stay where they are. */
function UnwrapButton({ box, onEdit }: { box: Block & { kind: 'loop' | 'parallel' }; onEdit: (ops: EditOp[]) => void }) {
  return <button type="button" title={unwrapTitle(box.kind)} onClick={() => onEdit([{ op: 'unwrap', block: box.id }])}>Unwrap (keep steps)</button>;
}

/** The bar over the selected card or cards. Over a stage, gate, `run` or `use`: Move earlier, Move later, Duplicate, Change
 *  agent (a stage), Repeat until…, Delete. Over a loop or parallel: Move earlier, Move later, Unwrap (keep steps), Delete
 *  (asks first, naming how many steps go). Over several: Repeat until…, Delete; off when they are not at one level. */
export function CardBar({ graph, ids, agents, verdictsOf, onEdit }: CardBarProps) {
  const [repeating, setRepeating] = useState(false);
  const blocks = ids.map((id) => findBlock(graph.blocks, id)).filter((b) => b !== null);
  if (blocks.length === 0) return null;
  const one = blocks.length === 1 ? blocks[0] : null;
  const range = wrapRange(graph, ids);
  const wrap = 'blocks' in range ? range.blocks : null;
  const canRepeat = wrap !== null && repeatChoices(graph, wrap, verdictsOf).length > 0;
  const remove = () => onEdit(removeOps(graph, blocks.map((b) => b.id)));
  const step = (dir: -1 | 1) => (one ? stepOp(graph, one.id, dir) : null);
  const earlier = step(-1);
  const later = step(1);
  const follow = one ? anchorOf(one) : undefined;
  return (
    <div role="toolbar" aria-label={one ? `Actions for ${one.name ?? one.id}` : 'Actions for the picked cards'}>
      <div className={styles.barRow}>
        {one && (
          <>
            <button type="button" aria-label="Move earlier" disabled={!earlier} onClick={() => earlier && onEdit([earlier], follow)}>←</button>
            <button type="button" aria-label="Move later" disabled={!later} onClick={() => later && onEdit([later], follow)}>→</button>
          </>
        )}
        {one && editableBlock(one) && (
          <button type="button" onClick={() => onEdit([{ op: 'duplicate', block: one.id, name: duplicateName(one.id, graph) }])}>Duplicate</button>
        )}
        {one?.kind === 'stage' && (
          <select aria-label="Change agent" value="" onChange={(ev) => ev.target.value && onEdit([{ op: 'set-agent', block: one.id, agent: ev.target.value }])}>
            <option value="" disabled>Change agent</option>
            {agents.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
        )}
        {(one === null || editableBlock(one)) && (
          <button type="button" aria-expanded={repeating} disabled={!canRepeat} onClick={() => setRepeating((r) => !r)}>Repeat until…</button>
        )}
        {(one?.kind === 'loop' || one?.kind === 'parallel') && <UnwrapButton box={one} onEdit={onEdit} />}
        <button type="button" disabled={wrap === null} onClick={remove}>Delete</button>
        {wrap === null && <span className={styles.why}>Pick cards at one level</span>}
      </div>
      {repeating && wrap !== null && (
        <RepeatForm
          graph={graph} blocks={wrap} verdictsOf={verdictsOf} onCancel={() => setRepeating(false)}
          onRepeat={(ops) => {
            setRepeating(false);
            // The new loop is the parent of the first block it wrapped (api.md §21.1): ids are never predicted.
            const first = findBlock(graph.blocks, wrap[0]);
            onEdit(ops, first ? { ...anchorOf(first), up: anchorOf(first).up + 1 } : undefined);
          }}
        />
      )}
    </div>
  );
}

/** A loop's test and limit as fields: "until [qa ▾] [is ▾] [pass ▾], at most [3] times". The value list offers the
 *  tested block's values; for an agent without declared verdicts, any name. `onMaxDone`: the limit left or Enter pressed
 *  in it; `enterSaves`: Enter in the result or the limit saves that field (the loop panel, which has no submit button). */
function TestFields({ choices, test, max, onTest, onMax, onMaxDone, enterSaves = false, maxWrong = false }: {
  choices: readonly RepeatChoice[]; test: Test; max: string;
  onTest: (t: Test, done: boolean) => void; onMax: (max: string) => void; onMaxDone?: () => void; enterSaves?: boolean; maxWrong?: boolean;
}) {
  const choice = choices.find((c) => c.id === test.block);
  const onEnter = (save: () => void) => (ev: KeyboardEvent<HTMLInputElement>) => {
    if (!enterSaves || ev.key !== 'Enter') return;
    ev.preventDefault();
    save();
  };
  return (
    <span className={styles.barRow}>
      until
      <select aria-label="Until" value={test.block} onChange={(ev) => {
        const next = choices.find((c) => c.id === ev.target.value);
        if (next) onTest({ block: next.id, not: test.not, value: firstValue(next) }, true);
      }}>
        {choices.map((c) => <option key={c.id} value={c.id}>{c.id}</option>)}
      </select>
      <select aria-label="Is or is not" value={test.not ? 'not' : 'is'} onChange={(ev) => onTest({ ...test, not: ev.target.value === 'not' }, true)}>
        <option value="is">is</option>
        <option value="not">is not</option>
      </select>
      {choice?.values ? (
        <select aria-label="Result" value={test.value} onChange={(ev) => onTest({ ...test, value: ev.target.value }, true)}>
          {(choice.values.includes(test.value) ? choice.values : [test.value, ...choice.values]).map((v) => <option key={v} value={v}>{v}</option>)}
        </select>
      ) : (
        <input aria-label="Result" size={8} value={test.value} onChange={(ev) => onTest({ ...test, value: ev.target.value.trim() }, false)}
          onBlur={() => onTest(test, true)} onKeyDown={onEnter(() => onTest(test, true))} />
      )}
      , at most
      <input aria-label="At most" type="number" min={1} step={1} value={max} aria-invalid={maxWrong || undefined}
        onChange={(ev) => onMax(ev.target.value)} onBlur={onMaxDone} onKeyDown={onEnter(() => onMaxDone?.())} />
      times
    </span>
  );
}

const wholeFrom1 = (max: string) => /^[1-9]\d*$/.test(max.trim());

/** "Repeat until…" (api.md §21.6): which step decides, what result ends the loop, at most how many rounds, pre-filled
 *  (the last stage, gate or run; its first value; 3), and whether the tested step's result goes to the loop's first
 *  stage in the next round (on). */
function RepeatForm({ graph, blocks, verdictsOf, onRepeat, onCancel }: {
  graph: Graph; blocks: readonly string[]; verdictsOf: (stage: Block) => string[];
  onRepeat: (ops: EditOp[]) => void; onCancel: () => void;
}) {
  const choices = repeatChoices(graph, blocks, verdictsOf);
  const last = choices[choices.length - 1];
  const [test, setTest] = useState<Test>({ block: last.id, not: false, value: firstValue(last) });
  const [max, setMax] = useState('3');
  const [hand, setHand] = useState(true);
  const to = feedbackStage(graph, blocks, test.block);
  const ready = wholeFrom1(max) && test.value !== '';
  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (ready) onRepeat(repeatOps(blocks, test, Number(max), hand ? to : null));
  };
  return (
    <form className={styles.repeat} aria-label="Repeat until" onSubmit={submit}>
      <span className={styles.barRow}>
        Repeat
        <TestFields choices={choices} test={test} max={max} onTest={(t) => setTest(t)} onMax={setMax} />
      </span>
      {to !== null && (
        <label>
          <input type="checkbox" checked={hand} onChange={(ev) => setHand(ev.target.checked)} />
          Hand {test.block}'s result to {to} in the next round
        </label>
      )}
      <span className={styles.barRow}>
        <button type="submit" disabled={!ready}>Repeat</button>
        <button type="button" onClick={onCancel}>Cancel</button>
      </span>
    </form>
  );
}

/** What the loop panel says under a limit it cannot save. */
export const MAX_HINT = 'At most: a whole number from 1.';

/** A loop's panel (api.md §21.6): its test and limit, each change one `set-loop`, saved when the field is left or on
 *  Enter; a limit that is not a whole number from 1 says so and sends nothing. Unwrap keeps its blocks (`unwrap`). */
export function LoopDetails({ graph, loop, editable, verdictsOf, onEdit }: {
  graph: Graph; loop: LoopBlock; editable: boolean; verdictsOf: (stage: Block) => string[]; onEdit: (ops: EditOp[]) => Promise<void>;
}) {
  const choices = repeatChoices(graph, [loop.id], verdictsOf);
  // The test the file has is always offered, also when its block is not one of the choices (a `use` inside, say).
  const shown = choices.some((c) => c.id === loop.until.block) ? choices : [{ id: loop.until.block, values: null }, ...choices];
  const [test, setTest] = useState<Test>(loop.until);
  const [max, setMax] = useState(String(loop.max));
  /** A limit was saved (left or Enter) that is not a whole number from 1: the hint shows until it is one. */
  const [tried, setTried] = useState(false);
  /** What was last sent: Enter and then leaving the field send it once. Back to the file's own once answered (a refusal
   *  keeps the panel, and the same value may be tried again). */
  const sent = useRef({ until: loop.until, max: loop.max });
  const send = (ops: EditOp[]) => void onEdit(ops).finally(() => {
    sent.current = { until: loop.until, max: loop.max };
  });
  const sameTest = (a: Test, b: Test) => a.block === b.block && a.not === b.not && a.value === b.value;
  const applyMax = () => {
    if (!wholeFrom1(max)) {
      setTried(true);
      return;
    }
    setTried(false);
    if (Number(max) === sent.current.max) return;
    sent.current = { ...sent.current, max: Number(max) };
    send([{ op: 'set-loop', block: loop.id, max: Number(max) }]);
  };
  const applyTest = (t: Test) => {
    if (t.value === '' || sameTest(t, sent.current.until)) return;
    sent.current = { ...sent.current, until: t };
    send([{ op: 'set-loop', block: loop.id, until: t }]);
  };
  if (!editable) return <p>Repeats until {loop.until.block} is {loop.until.not ? 'not ' : ''}{loop.until.value}, at most {loop.max} times.</p>;
  return (
    <div>
      <form className={styles.repeat} aria-label="Loop" onSubmit={(ev) => {
        ev.preventDefault();
        applyMax();
      }}>
        <span className={styles.barRow}>
          Repeat
          <TestFields
            choices={shown} test={test} max={max}
            onTest={(t, done) => {
              setTest(t);
              if (done) applyTest(t);
            }}
            onMax={setMax}
            onMaxDone={applyMax}
            enterSaves
            maxWrong={tried && !wholeFrom1(max)}
          />
        </span>
        {tried && !wholeFrom1(max) && <p className={styles.fieldHint} role="alert">{MAX_HINT}</p>}
        <span className={styles.barRow}>
          <UnwrapButton box={loop} onEdit={(ops) => void onEdit(ops)} />
        </span>
      </form>
    </div>
  );
}
