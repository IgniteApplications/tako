import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from 'react';
import type { AgentInfo, Agents, Block, EditOp, Graph, Performer, Place, TemplateFile, TemplateRenamed } from './contract';
import { Refused, Stale, type Send, type Server } from './data';
import { Badge } from './Badge';
import { findBlock } from './graph';
import { blockTitle, problemText } from './labels';
import {
  INPUTS_HINT_PANEL, INPUTS_NODE, taskParameter, boxOp, editableBlock, freeName, isName, parameterUses, getsBoxes, removeWarning, runBlocked, newGateInputs, newStageInputs, defaultText, useParts, type GetsBox,
  anchorOf, duplicateName, findAnchor, kindWord, movableBlock, refusalText, stepOp, type Anchor,
  agentProject, opsProjects, otherRepoQuestion,
} from './builderRules';
import { openAgentGroups, rememberAgentGroups } from './remember';
import { AGENT_DRAG, BuilderCanvas } from './BuilderCanvas';
import { CardBar, LoopDetails } from './CardBar';
import { Markdown } from './Markdown';
import { TaskBox } from './TaskBox';
import { NameEdit } from './NameEdit';
import { runName } from './RunName';
import { stillNamedLead, type StillNamed } from './rename';
import { TextEditor } from './TextEditor';
import type { BoxSaved } from './useSavedBox';
import styles from './Builder.module.css';
import { STOPPED, shownError } from './presence';
import { useAgain } from './useBack';

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Each template's edit queue, kept past the builder: opened again, it reads the file only once the last edit landed. */
const queues = new WeakMap<Server, Map<string, Promise<unknown>>>();

/** Per pipeline (`project:name`), the other projects whose agents the user agreed to bring in: asked once each, for as
 *  long as the page is open. */
const agreed = new WeakMap<Server, Map<string, Set<string>>>();

/** What one write to the file came to: saved, 409 (the file as it is now), refused (the server's words), or dropped
 *  (made on a picture a 409 before it replaced). */
type Outcome = { kind: 'saved'; file: TemplateFile } | { kind: 'stale'; file: TemplateFile } | { kind: 'refused'; message: string } | { kind: 'dropped' };

/** A block's own text, as its box holds it: a stage's task, a gate's message, a run's command (api.md §16.2). */
const ownText = (b: Block | null): string | null =>
  b?.kind === 'stage' ? b.task ?? '' : b?.kind === 'gate' ? b.message ?? '' : b?.kind === 'run' && b.command.kind === 'text' ? b.command.value : null;

/** A stage's performer as the language names it: another project's agent with its prefix (api.md §19.9). */
const performerRef = (p: Performer) => (p.project === null ? p.name : `${p.project}/${p.name}`);

/** What the "Add approval step" button says on hover (api.md §21.6). */
export const APPROVAL_TITLE = 'The run pauses here until you approve. You see the results of the steps before it.';

/** One step of undo or redo (api.md §21.7): write `to` while the file is still at version `at`; `from` is the text it
 *  replaces, for the step back. In the tab's memory only. */
interface Step { to: string; at: string; from: string }

/** Whether a key event comes from a text field, where keys type (and Cmd+Z undoes typing), never gestures. */
const typing = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || t.matches('textarea, select, .cm-content, input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit])'));

/** What the side panel of the builder shows. */
type Side = { kind: 'agent'; name: string } | { kind: 'block'; id: string } | { kind: 'inputs' } | { kind: 'text' } | null;

export interface BuilderProps {
  server: Server;
  project: string;
  /** The project's E13 name, first in the header; its path is the tooltip (api.md §15.5 a). */
  projectName: string;
  /** How its header names the project (api.md §9.1 `label`); the name when not given. The badge stays the name's. */
  projectLabel?: string;
  projectPath: string | null;
  /** The template being built. */
  name: string;
  /** E26's answer when the template was just made; otherwise E27 is read. */
  initial: TemplateFile | null;
  /** The project's default framework: whether it offers this template decides Run too (api.md §13.6). */
  framework: string;
  /** Run: New run opens with this template chosen. */
  onRun: (name: string) => void;
  onClose: () => void;
  /** Each edit the server saved (E28 200): the side bar's row reads it again. */
  onSaved?: () => void;
  /** A box's 409 prompt shows (true) or is answered (false): the builder is not left until it is (api.md §16.4). */
  onHold?: (held: boolean) => void;
  /** The template answered 404 (gone from disk): its tab closes (api.md §18.6). */
  onGone?: () => void;
  /** Another project's E13 name by its id, for its badge in the agent list and on a card (api.md §19.9). */
  nameOf?: (id: string) => string;
  /** E43 answered with another name (api.md §27.4): the tab follows it. */
  onRenamed?: (file: TemplateRenamed) => void;
  /** Said under the header: what a rename left naming the old name, each run a link that opens it. */
  stillNamed?: { old: string; items: readonly StillNamed[] } | null;
  onOpenRun?: (id: string) => void;
  runHref?: (id: string) => string;
  /** A template the note names: its builder tab opens, as a run's link opens the run. */
  onOpenTemplate?: (name: string) => void;
  templateHref?: (name: string) => string;
}

/** One group of the agent list (api.md §19.9): the home project's agents, or another project's, each named as a stage's
 *  performer names it (`shop-web/frontend-engineer`). `project`: null for home. */
interface AgentGroup { project: { id: string; handle: string; name: string } | null; agents: { ref: string; info: AgentInfo }[] }

/** E25 as the side lists it: home first, then each other project with agents of its own. */
function agentGroups(list: Agents, nameOf: (id: string) => string): AgentGroup[] {
  return [
    { project: null, agents: list.agents.map((info) => ({ ref: info.name, info })) },
    ...list.projects.map((p) => ({
      project: { id: p.id, handle: p.handle, name: nameOf(p.id) },
      agents: p.agents.map((info) => ({ ref: `${p.handle}/${info.name}`, info })),
    })),
  ];
}

/** The pipeline builder (api.md §13): agents at the side, the pipeline on the canvas, every gesture saved at once. */
export function Builder({
  server, project, projectName, projectLabel = projectName, projectPath, name, initial, framework, onRun, onClose, onSaved, onHold, onGone, nameOf, onRenamed,
  stillNamed = null, onOpenRun, runHref, onOpenTemplate, templateHref,
}: BuilderProps) {
  const [file, setFile] = useState<TemplateFile | null>(initial);
  const latest = useRef<TemplateFile | null>(initial);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [agents, setAgents] = useState<{ list: Agents | null; error: string | null }>({ list: null, error: null });
  const groups = useMemo(() => {
    const list = agents.list;
    return list ? agentGroups(list, (id) => nameOf?.(id) ?? list.projects.find((p) => p.id === id)?.handle ?? id) : [];
  }, [agents.list, nameOf]);
  /** Every agent a stage can name, by that name: home ones plain, another project's with its prefix. */
  const allAgents = useMemo(() => groups.flatMap((g) => g.agents), [groups]);
  /** Another project's E13 name by its handle, for a card's badge. */
  const handleName = useCallback(
    (handle: string) => groups.find((g) => g.project?.handle === handle)?.project?.name ?? handle,
    [groups],
  );
  const [offered, setOffered] = useState<boolean | null>(null);
  /** The other projects' agent groups unfolded in the sidebar, by project id; all start folded (kept per browser). */
  const [unfolded, setUnfolded] = useState<string[]>(openAgentGroups);
  const fold = (id: string) => setUnfolded((open) => {
    const next = open.includes(id) ? open.filter((x) => x !== id) : [...open, id];
    rememberAgentGroups(next);
    return next;
  });
  /** The question shown before a step of another project's agent is added or set: Continue (true) or Cancel. */
  const [asking, setAsking] = useState<{ repo: string; answer: (yes: boolean) => void } | null>(null);
  const askingRef = useRef(asking);
  askingRef.current = asking;
  /** The Text panel's "Saving…" or "Saved", next to the file's name. */
  const [textState, setTextState] = useState('');
  const [side, setShownSide] = useState<Side>(null);
  /** A box's 409 prompt shows: its panel stays until Keep mine or Take the file, so what was typed is not dropped. */
  const held = useRef(false);
  const holding = useRef(onHold);
  useEffect(() => {
    holding.current = onHold;
  }, [onHold]);
  const hold = useCallback((stale: boolean) => {
    held.current = stale;
    holding.current?.(stale);
  }, []);
  const setSide = useCallback((next: SetStateAction<Side>) => {
    if (!held.current) setShownSide(next);
  }, []);
  /** Closes the side panel; Text stays open while the file does not parse: it is where the file is fixed (api.md §16.4). */
  const close = useCallback(() => setSide((s) => (s?.kind === 'text' && latest.current?.graph === null ? s : null)), [setSide]);
  const [edge, setEdge] = useState<string | null>(null);
  /** Cards picked with Shift-click, two or more (api.md §21.6); [] otherwise. */
  const [picked, setPicked] = useState<string[]>([]);
  /** The last gesture's refusal, in the server's words; `stale`: the file changed on disk and was read again. `near`: the
   *  cards it was about, next to which it is said. */
  const [notice, setNotice] = useState<{ text: string; stale: boolean; near?: readonly string[] } | null>(null);
  /** Undo and redo (api.md §21.7): every E28 call this tab applied, until any other write. */
  const undos = useRef<Step[]>([]);
  const redos = useRef<Step[]>([]);
  /** Whether there is a step to undo and to redo, for the canvas's Undo and Redo buttons. */
  const [steps, setSteps] = useState({ undo: false, redo: false });
  const counted = useCallback(() => setSteps({ undo: undos.current.length > 0, redo: redos.current.length > 0 }), []);
  const forget = useCallback(() => {
    undos.current = [];
    redos.current = [];
    counted();
  }, [counted]);

  const show = useCallback((f: TemplateFile) => {
    latest.current = f;
    setFile(f);
    // A file that does not parse opens Text, which stays open once it is fixed: the cursor is still in it.
    if (f.graph === null) setSide((s) => (s?.kind === 'agent' ? s : { kind: 'text' }));
  }, [setSide]);

  const gone = useRef(onGone);
  useEffect(() => {
    gone.current = onGone;
  }, [onGone]);
  const reload = useCallback(() =>
    server.template(project, name).then((f) => {
      forget();
      show(f);
    }, (err: unknown) => {
      if (err instanceof Refused && err.status === 404) gone.current?.();
      setLoadError(message(err));
    }), [server, project, name, show, forget]);

  const key = `${project}:${name}`;
  /** Whether the user agrees to these other projects' agents in this pipeline: asked the first time per project (and
   *  again after a Cancel). */
  const agree = useCallback(async (handles: readonly string[]): Promise<boolean> => {
    if (!agreed.has(server)) agreed.set(server, new Map());
    const byPipeline = agreed.get(server);
    const yes = byPipeline?.get(key) ?? new Set<string>();
    byPipeline?.set(key, yes);
    for (const h of handles) {
      if (yes.has(h)) continue;
      const ok = await new Promise<boolean>((resolve) => setAsking({ repo: handleName(h), answer: (a) => {
        setAsking(null);
        resolve(a);
      } }));
      if (!ok) return false;
      yes.add(h);
    }
    return true;
  }, [server, key, handleName]);
  const queue = useRef<Promise<unknown>>(queues.get(server)?.get(key) ?? Promise.resolve());
  /** Gestures queued or on their way: Run waits for them. */
  const [pending, setPending] = useState(0);

  useEffect(() => {
    if (initial === null) void queue.current.then(reload);
    server.agents(project).then(
      (list) => setAgents({ list, error: null }),
      (err: unknown) => setAgents({ list: null, error: message(err) }),
    );
    server.templates(project, framework).then(
      (t) => setOffered(t.templates.some((x) => x.name === name)),
      () => setOffered(null),
    );
    // Once per template: `initial` is only where it starts, so it is not a dependency.
  }, [server, project, name, framework]);

  // Tako back after it was stopped (api.md §37.5): what could not be read meanwhile is read again.
  const fileBack = useAgain(loadError === STOPPED);
  useEffect(() => {
    if (fileBack === 0) return;
    setLoadError(null);
    void queue.current.then(reload);
    // Once per return, not again when `reload` changes.
  }, [fileBack]);
  const agentsBack = useAgain(agents.error === STOPPED);
  useEffect(() => {
    if (agentsBack === 0) return;
    server.agents(project).then(
      (list) => setAgents({ list, error: null }),
      (err: unknown) => setAgents({ list: null, error: message(err) }),
    );
  }, [agentsBack]);

  /** Every write to the file goes on one queue, one after the other, each on the version the one before returned:
   *  the canvas's gestures and the card's text (E28), and the Text panel (E30) (api.md §16.4). */
  const enqueue = useCallback(<T,>(step: () => Promise<T>): Promise<T> => {
    const run = queue.current.then(step);
    queue.current = run;
    if (!queues.has(server)) queues.set(server, new Map());
    queues.get(server)?.set(key, run);
    setPending((n) => n + 1);
    void run.finally(() => setPending((n) => n - 1));
    return run;
  }, [server, key]);

  /** A home or shipped template is copied into `.tako/` by the first write, never by opening it (E26 `from`). */
  const own = useCallback(async (f: TemplateFile): Promise<TemplateFile> => {
    if (f.source === 'repository') return f;
    const copy = await server.createTemplate(project, { name: f.name, from: f.name });
    show(copy);
    return copy;
  }, [server, project, show]);

  /** A 409 drops the gestures already queued: they were made on a picture that is no longer the file. */
  const picture = useRef(0);
  /** The latest onSaved, so a new function from the parent never re-creates `edit`. */
  const saved = useRef(onSaved);
  useEffect(() => {
    saved.current = onSaved;
  }, [onSaved]);
  /** A refusal of E28 or E30: a 409 with the file shows the file now; a 409 without it reads the file again. */
  const refusal = useCallback(async (err: unknown, f: TemplateFile, say: boolean, near?: readonly string[]): Promise<Outcome> => {
    if (err instanceof Refused && err.status === 409) {
      picture.current++;
      forget();
    }
    if (err instanceof Stale) {
      const now = { ...f, ...err.now };
      show(now);
      if (say) setNotice({ text: err.message, stale: true });
      return { kind: 'stale', file: now };
    }
    if (say) setNotice({ text: message(err), stale: false, near });
    // Not editable any more (409 without the file): what the file is now decides.
    if (err instanceof Refused && err.status === 409) await reload();
    return { kind: 'refused', message: message(err) };
  }, [show, reload, forget]);

  /** Gestures go to E28. `ops` given as a function are made from the graph as it is then, so names are free against
   *  every edit before them. */
  const write = useCallback((ops: EditOp[] | ((graph: Graph) => EditOp[]), say = true, send?: Send, near?: readonly string[]): Promise<Outcome> => {
    const seen = picture.current;
    return enqueue(async (): Promise<Outcome> => {
      let f = latest.current;
      if (!f?.graph || seen !== picture.current) return { kind: 'dropped' };
      try {
        f = await own(f);
        if (!f.graph) return { kind: 'dropped' };
        const now = await server.editTemplate(project, f.name, { version: f.version, ops: typeof ops === 'function' ? ops(f.graph) : ops }, send);
        const file = { ...f, ...now };
        // Undo writes the text before this call back, while the file is still what this call made (api.md §21.7).
        undos.current.push({ to: f.text, at: file.version, from: file.text });
        redos.current = [];
        counted();
        show(file);
        setNotice(null);
        saved.current?.();
        return { kind: 'saved', file };
      } catch (err) {
        return refusal(err, f, say, near);
      }
    });
  }, [enqueue, own, refusal, server, project, show, counted]);
  /** A gesture. A box still holding unsaved typing is left first, so its save is queued ahead (api.md §16.4): the
   *  canvas may keep the focus where it is (a drag that prevents the mousedown). `near`: the cards a refusal is said by. */
  const edit = useCallback((ops: EditOp[] | ((graph: Graph) => EditOp[]), near?: readonly string[]) => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.matches('textarea, .cm-content')) active.blur();
    return write(ops, true, undefined, near).then((o) => o.kind === 'saved');
  }, [write]);

  /** The Text panel's save (E30): the whole text, on the version it was made on. A 409 is told by the box, not here. */
  const saveText = useCallback((text: string, version: string, send: Send): Promise<BoxSaved> => enqueue(async (): Promise<BoxSaved> => {
    let f = latest.current;
    if (!f) return { kind: 'refused', message: 'Loading…' };
    try {
      const copied = f.source !== 'repository';
      f = await own(f);
      const now = await server.saveText(project, f.name, { version: copied ? f.version : version, text }, send);
      // Any other write ends undo (api.md §21.7).
      forget();
      show(now);
      setNotice(null);
      saved.current?.();
      return { kind: 'saved', text: now.text, version: now.version };
    } catch (err) {
      const o = await refusal(err, f, false);
      return o.kind === 'stale' ? { kind: 'stale', text: o.file.text, version: o.file.version } : { kind: 'refused', message: o.kind === 'refused' ? o.message : '' };
    }
  }), [enqueue, own, refusal, server, project, show, forget]);

  /** E43 from the header (api.md §27.4), on the queue after every write before it, with the version they left. Refused,
   *  it throws the server's words for the name field; a changed file is shown as it is now. */
  const renamed = useRef(onRenamed);
  useEffect(() => {
    renamed.current = onRenamed;
  }, [onRenamed]);
  const rename = useCallback(async (typed: string) => {
    const outcome = await enqueue(async (): Promise<{ file: TemplateRenamed } | { err: unknown }> => {
      const f = latest.current;
      if (!f) return { err: new Error('Loading…') };
      try {
        return { file: await server.renameTemplate(project, f.name, { version: f.version, name: typed.trim() }) };
      } catch (err) {
        if (err instanceof Stale) {
          forget();
          show({ ...f, ...err.now });
        }
        return { err };
      }
    });
    if ('err' in outcome) throw outcome.err;
    // Any other write ends undo (api.md §21.7); the tab then starts anew under the new name.
    forget();
    if (outcome.file.name === latest.current?.name) return;
    renamed.current?.(outcome.file);
  }, [enqueue, server, project, show, forget]);

  /** Undo (`back`) or redo: the step's text written through E30 on the version it was made from (api.md §21.7). A 409
   *  means the file changed elsewhere: nothing is written and both stacks are cleared. */
  const replay = useCallback((back: boolean) => enqueue(async () => {
    const [from, onto] = back ? [undos.current, redos.current] : [redos.current, undos.current];
    const step = from.pop();
    const f = latest.current;
    if (!step || !f) return;
    try {
      const now = await server.saveText(project, f.name, { version: step.at, text: step.to });
      onto.push({ to: step.from, at: now.version, from: step.to });
      counted();
      show(now);
      setNotice(null);
      saved.current?.();
    } catch (err) {
      forget();
      if (err instanceof Stale) {
        picture.current++;
        show({ ...f, ...err.now });
        setNotice({ text: back ? 'Cannot undo — the file changed.' : 'Cannot redo — the file changed.', stale: false });
      } else setNotice({ text: message(err), stale: false });
    }
  }), [enqueue, server, project, show, forget, counted]);

  /** A card's box (E28 `set-text`): what the block's text is after the answer. Its refusal is told under the box. */
  const saveBlockText = useCallback(async (id: string, text: string, send: Send): Promise<BoxSaved> => {
    const o = await write([{ op: 'set-text', block: id, text: text.trim() === '' ? null : text }], false, send);
    if (o.kind === 'refused') return o;
    const f = o.kind === 'dropped' ? latest.current : o.file;
    const now = { text: ownText(f?.graph ? findBlock(f.graph.blocks, id) : null) ?? '', version: f?.version ?? '' };
    return o.kind === 'saved' ? { kind: 'saved', ...now } : { kind: 'stale', ...now };
  }, [write]);

  const graph = file?.graph ?? null;
  const problems = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of file?.problems ?? []) if (p.block !== null && !m.has(p.block)) m.set(p.block, p.message);
    return m;
  }, [file]);

  /** Removing a block that takes more than itself with it (its task text, its comments, a test on it) asks first. */
  /** An agent of another project (Change agent) asks first, the first time per project. */
  const editChecked = useCallback((ops: EditOp[], near?: readonly string[]): Promise<boolean> => {
    const checked = (): Promise<boolean> => {
      const f = latest.current;
      for (const o of ops) {
        const warning = o.op === 'remove' && f ? removeWarning(f, o.block) : null;
        if (warning && !window.confirm(warning)) return Promise.resolve(false);
      }
      return edit(ops, near);
    };
    const others = opsProjects(ops);
    return others.length === 0 ? checked() : agree(others).then((yes) => (yes ? checked() : false));
  }, [edit, agree]);

  /** A gesture on cards (the quick actions, their keys, a drag): a refusal is said next to them; `follow` is selected in
   *  the answer (a loop renumbered or new, api.md §21.1). */
  const gesture = useCallback(async (ops: EditOp[], near: readonly string[], follow?: Anchor) => {
    if (!(await editChecked(ops, near)) || !follow) return;
    const id = latest.current?.graph ? findAnchor(latest.current.graph, follow) : null;
    if (id !== null) {
      setPicked([]);
      setSide({ kind: 'block', id });
    }
  }, [editChecked, setSide]);

  /** A new stage gets the pipeline's task and context, and the result of the stage before it (gates and runs passed over).
   *  Another project's agent asks first, the first time per project. */
  const addStage = async (agent: string, place: Place) => {
    const other = agentProject(agent);
    if (other !== null && !(await agree([other]))) return;
    void edit((g) => {
      const inputs = newStageInputs(g, place);
      return [{ op: 'add-stage', name: freeName(agent, g), agent, ...(inputs.length > 0 ? { inputs } : {}), ...place }];
    });
  };
  /** A new approval step (a gate) gets the results of the blocks before it (their diffs), so there is something to review at it. */
  const addGate = () => void edit((g) => {
    const inputs = newGateInputs(g, {});
    return [{ op: 'add-gate', name: freeName('approve', g), ...(inputs.length > 0 ? { inputs } : {}) }];
  });

  /** A home or shipped template takes gestures too: the first one copies it (see `edit`). */
  const copyFirst = file !== null && file.source !== 'repository';
  const editable = file !== null && graph !== null && (file.editable || copyFirst);
  const blocked = pending > 0 ? 'Saving your last change…' : file ? runBlocked(file, offered, framework) : 'Loading…';
  const block = side?.kind === 'block' && graph ? findBlock(graph.blocks, side.id) : null;
  const agent = side?.kind === 'agent' ? allAgents.find((a) => a.ref === side.name) ?? null : null;
  // Esc closes the panel and clears the selection, wherever the focus is (a box, a button, a card, the Agent list). In a
  // text field the first Esc leaves the field and the next one closes. An open Agent list takes its Esc itself (the browser
  // never passes it on), so it closes the list only. On window, in the capture phase: no element can stop it.
  useEffect(() => {
    const onKey = (ev: globalThis.KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      // An open question takes Esc as Cancel, and only that.
      if (askingRef.current) {
        ev.preventDefault();
        askingRef.current.answer(false);
        return;
      }
      const t = ev.target;
      // CodeMirror's editable area is a contenteditable `.cm-content`, a text field too.
      if (t instanceof HTMLElement && t.matches('textarea, .cm-content, input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit])')) {
        t.blur();
        return;
      }
      close();
      setEdge(null);
      setPicked([]);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [close]);
  /** A block's panel lasts only while the block does (removed, or gone from the file read again). */
  const shown = side?.kind === 'block' && block === null ? null : side;
  /** The cards the quick actions are for: the picked ones, else the selected card. */
  const live = graph ? picked.filter((id) => findBlock(graph.blocks, id) !== null) : [];
  const barIds = live.length >= 2 ? live : shown?.kind === 'block' && block && movableBlock(block) ? [block.id] : [];
  /** What a stage's agent declares it ends on (E25 `verdicts`). */
  const verdictsOf = useCallback((b: Block) =>
    (b.kind === 'stage' ? allAgents.find((a) => a.ref === performerRef(b.performer))?.info.verdicts : undefined) ?? [], [allAgents]);
  const agentChoices = useMemo(() => [...allAgents.filter((a) => a.info.problem === null).map((a) => a.ref),
    ...(graph?.parameters.filter((p) => p.kind === 'agent').map((p) => p.name) ?? [])], [allAgents, graph]);

  // The quick actions' keys (api.md §21.6), with the focus anywhere but a text field: Cmd/Ctrl+D duplicates, Alt+Left/Up
  // and Alt+Right/Down move, Cmd/Ctrl+Z and Cmd/Ctrl+Shift+Z undo and redo. Delete and Backspace are React Flow's.
  const keys = useRef<(ev: globalThis.KeyboardEvent) => void>(() => {});
  keys.current = (ev) => {
    if (typing(ev.target) || held.current || askingRef.current || !editable || !graph) return;
    const cmd = ev.metaKey || ev.ctrlKey;
    const one = barIds.length === 1 ? findBlock(graph.blocks, barIds[0]) : null;
    if (cmd && !ev.altKey && ev.key.toLowerCase() === 'z') {
      ev.preventDefault();
      void replay(!ev.shiftKey);
    } else if (cmd && !ev.altKey && !ev.shiftKey && ev.key.toLowerCase() === 'd' && one) {
      ev.preventDefault();
      if (editableBlock(one)) void gesture([{ op: 'duplicate', block: one.id, name: duplicateName(one.id, graph) }], [one.id]);
    } else if (ev.altKey && !cmd && one && ev.key.startsWith('Arrow')) {
      ev.preventDefault();
      const op = stepOp(graph, one.id, ev.key === 'ArrowLeft' || ev.key === 'ArrowUp' ? -1 : 1);
      if (op) void gesture([op], [one.id], anchorOf(one));
    }
  };
  useEffect(() => {
    const onKey = (ev: globalThis.KeyboardEvent) => keys.current(ev);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  /** A refusal next to its cards while they are on the canvas; else at the top. */
  const near = notice?.near && graph && notice.near.every((id) => findBlock(graph.blocks, id) !== null) ? notice.near : null;

  return (
    <div className={`${styles.builder} ${shown ? (shown.kind === 'text' ? styles.withText : styles.withSide) : ''}`}>
      <header className={styles.head}>
        <span title={projectPath ?? undefined}><Badge name={projectName} /> {projectLabel} ·</span>
        {/* Click to rename (api.md §27.3): Enter saves (E43), Escape cancels. */}
        <NameEdit text={`pipeline ${name}`} value={name} label="Pipeline name" onSave={rename} className={styles.pipeName} />
        {file && <span className={styles.file} title={file.file}>{file.file}</span>}
        {copyFirst && <span className={styles.why}>{file.source}: your first change copies it to .tako/{name}.tako</span>}
        <button type="button" aria-pressed={side?.kind === 'text'} onClick={() => (side?.kind === 'text' ? close() : setSide({ kind: 'text' }))}>Text</button>
        {editable && <button type="button" onClick={addGate} title={APPROVAL_TITLE}>Add approval step</button>}
        <span className={styles.runArea}>
          {blocked && file && <span className={styles.why}>{blocked}</span>}
          <button type="button" className={styles.run} disabled={blocked !== null} onClick={() => onRun(name)}>Run</button>
          <button type="button" onClick={() => !held.current && onClose()}>Close</button>
        </span>
      </header>
      {notice && !near && shownError(notice.text) && (
        <p role="alert" className={styles.notice}>
          {notice.stale && !notice.text.startsWith('The file changed on disk') ? `The file changed on disk. ${notice.text}` : refusalText(notice.text)}
        </p>
      )}
      {shownError(loadError) && <p role="alert" className={styles.notice}>{loadError}</p>}
      {stillNamed && (
        <p role="status" className={styles.notice}>
          {stillNamedLead(stillNamed.old)}
          {stillNamed.items.map((x, i) => (
            <Fragment key={`${x.kind}:${x.name}`}>
              {i > 0 && ', '}
              {x.kind === 'run' ? (
                <>
                  run{' '}
                  <a
                    href={runHref?.(x.name)}
                    title={x.name}
                    onClick={(ev) => {
                      ev.preventDefault();
                      onOpenRun?.(x.name);
                    }}
                  >
                    {runName(x.name)}
                  </a>
                </>
              ) : (
                <>
                  template{' '}
                  <a
                    href={templateHref?.(x.name)}
                    onClick={(ev) => {
                      ev.preventDefault();
                      onOpenTemplate?.(x.name);
                    }}
                  >
                    {x.name}
                  </a>
                </>
              )}
            </Fragment>
          ))}
          .
        </p>
      )}
      {/* With Text open, its line marks and its list say the problems: not a third time here. */}
      {file && file.problems.length > 0 && shown?.kind !== 'text' && (
        <section className={styles.problems} aria-label="Problems">
          <h3><span aria-hidden="true">!</span> {file.problems.length === 1 ? '1 problem' : `${file.problems.length} problems`}</h3>
          <ul>
            {file.problems.map((p, i) => (
              <li key={i}>
                {p.block !== null && graph && findBlock(graph.blocks, p.block) ? (
                  <button type="button" className={styles.problemButton} onClick={() => setSide({ kind: 'block', id: p.block ?? '' })}>
                    {problemText(p)}
                  </button>
                ) : problemText(p)}
              </li>
            ))}
          </ul>
        </section>
      )}

      <nav className={styles.agents} aria-label="Agents">
        <h3>Agents</h3>
        {shownError(agents.error) && <p role="alert" className={styles.notice}>{agents.error}</p>}
        {groups.map((g) => {
          const list = (
            <ul>
              {g.agents.map(({ ref, info: a }) => (
                <li key={ref}>
                  <button
                    type="button"
                    draggable={editable && a.problem === null}
                    aria-pressed={side?.kind === 'agent' && side.name === ref}
                    onClick={() => setSide({ kind: 'agent', name: ref })}
                    onDragStart={(ev) => {
                      ev.dataTransfer.setData(AGENT_DRAG, ref);
                      ev.dataTransfer.effectAllowed = 'copy';
                    }}
                  >
                    <span className={styles.agentName}>{a.name}</span>
                    {a.problem !== null && <span className={styles.agentProblem}><span aria-hidden="true">!</span> cannot be read</span>}
                  </button>
                </li>
              ))}
            </ul>
          );
          if (g.project === null) return <Fragment key="">{list}</Fragment>;
          // Another project's agents (api.md §19.9): under its badge and name, folded until opened; a stage of one works in
          // that project's repository, which its head says.
          const open = unfolded.includes(g.project.id);
          const id = g.project.id;
          return (
            <section key={id} role="group" aria-label={`Agents of ${g.project.name}`} className={styles.agentGroup}>
              <h4 className={styles.agentGroupHead}>
                <button type="button" aria-expanded={open} onClick={() => fold(id)}>
                  <Badge name={g.project.name} small /> {g.project.name} · runs in the {g.project.name} repository
                </button>
              </h4>
              {open && list}
            </section>
          );
        })}
      </nav>

      <div className={styles.canvas}>
        {graph && (
          <BuilderCanvas
            graph={graph}
            problems={problems}
            editable={editable}
            selectedId={shown?.kind === 'block' ? shown.id : shown?.kind === 'inputs' ? INPUTS_NODE : null}
            picked={live.length >= 2 ? live : []}
            selectedEdge={edge}
            onSelect={(id, _byKey, shift) => {
              // A refusal said next to a card is about the last gesture: a new selection lets it go.
              setNotice((n) => (n?.near ? null : n));
              // Shift-click adds a card to the picked ones (api.md §21.6); two or more close the panel (it shows one block).
              const target = id === null ? null : findBlock(graph.blocks, id);
              const current = live.length >= 2 ? live : shown?.kind === 'block' ? [shown.id] : [];
              if (shift && target && movableBlock(target) && current.length > 0) {
                const next = current.includes(target.id) ? current.filter((x) => x !== target.id) : [...current, target.id];
                if (next.length >= 2) {
                  setPicked(next);
                  setSide(null);
                  return;
                }
                setPicked([]);
                setSide(next.length === 1 ? { kind: 'block', id: next[0] } : null);
                return;
              }
              setPicked([]);
              setSide(id === null ? null : id === INPUTS_NODE ? { kind: 'inputs' } : { kind: 'block', id });
            }}
            onSelectEdge={setEdge}
            onEdit={editChecked}
            onDropAgent={(agent, place) => void addStage(agent, place)}
            projectName={handleName}
            onMove={(id, place) => {
              const moving = findBlock(graph.blocks, id);
              setPicked([]);
              setSide({ kind: 'block', id });
              void gesture([{ op: 'move', block: id, ...place }], [id], moving ? anchorOf(moving) : undefined);
            }}
            toolbar={editable && barIds.length > 0 ? {
              ids: barIds,
              content: (
                <CardBar key={barIds.join(' ')} graph={graph} ids={barIds} agents={agentChoices} verdictsOf={verdictsOf}
                  onEdit={(ops, follow) => void gesture(ops, barIds, follow)} />
              ),
            } : null}
            nearNotice={near && notice && shownError(notice.text) ? { ids: near, text: refusalText(notice.text) } : null}
            history={editable ? { undo: steps.undo, redo: steps.redo, onUndo: () => void replay(true), onRedo: () => void replay(false) } : null}
          />
        )}
        {file && !graph && <p className={styles.broken}><span aria-hidden="true">!</span> This file does not parse — fix it in Text</p>}
      </div>

      {shown && side && (
        <aside className={styles.side} data-panel aria-label={side.kind === 'agent' ? `Agent ${side.name}` : side.kind === 'text' ? 'Text' : side.kind === 'inputs' ? 'Inputs' : 'Block'}>
          <header className={styles.sideHead}>
            <h2>{side.kind === 'agent' ? side.name : side.kind === 'text' ? file?.file ?? name : side.kind === 'inputs' ? 'Inputs' : block ? blockTitle(block) : side.id}</h2>
            {side.kind === 'text' && <span className={styles.boxState} aria-live="polite">{textState}</span>}
            <button type="button" onClick={close} aria-label="Close">×</button>
          </header>
          {side.kind === 'agent' && agent && (
            <AgentDetails agent={agent.info} onAdd={editable && agent.info.problem === null ? () => void addStage(agent.ref, {}) : null} />
          )}
          {side.kind === 'text' && file && <TextEditor file={file} save={saveText} onStale={hold} onState={setTextState} />}
          {side.kind === 'inputs' && graph && <InputsDetails graph={graph} onOpen={(id) => setSide({ kind: 'block', id })} onText={() => setSide({ kind: 'text' })} />}
          {side.kind === 'block' && block?.kind === 'loop' && graph && (
            <div className={styles.details}>
              <LoopDetails
                key={`${block.id} ${block.until.block} ${block.until.not} ${block.until.value} ${block.max}`}
                graph={graph} loop={block} editable={editable && movableBlock(block)} verdictsOf={verdictsOf}
                onEdit={(ops) => gesture(ops, [block.id])}
              />
            </div>
          )}
          {side.kind === 'block' && block && graph && (
            <BlockDetails
              key={block.id}
              block={block}
              graph={graph}
              problems={(file?.problems ?? []).filter((p) => p.block === block.id).map(problemText)}
              agents={agentChoices}
              editable={editable && editableBlock(block)}
              version={file?.version ?? ''}
              agentTask={block.kind === 'stage' ? allAgents.find((a) => a.ref === performerRef(block.performer))?.info.task ?? null : null}
              onEdit={async (ops, renamed) => {
                if ((await editChecked(ops)) && renamed) setSide({ kind: 'block', id: renamed });
              }}
              onText={(text, send) => saveBlockText(block.id, text, send)}
              onStale={hold}
            />
          )}
        </aside>
      )}
      {asking && (
        <div className={styles.askBack}>
          <div role="alertdialog" aria-modal="true" aria-labelledby="builder-ask" className={styles.ask}>
            <p id="builder-ask">{otherRepoQuestion(asking.repo)}</p>
            <span className={styles.row}>
              <button type="button" autoFocus onClick={() => asking.answer(true)}>Continue</button>
              <button type="button" onClick={() => asking.answer(false)}>Cancel</button>
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

/** The pipeline's parameters: each with its kind and the blocks that use it, each block a button that opens its card
 *  (where its inputs are ticked), and which one New run's Task box fills (E15 `task`). Values are given at New run;
 *  parameters are edited in Text (api.md §16.4). */
function InputsDetails({ graph, onOpen, onText }: { graph: Graph; onOpen: (id: string) => void; onText: () => void }) {
  const uses = parameterUses(graph);
  const task = taskParameter(graph);
  return (
    <div className={styles.details}>
      <p className={styles.muted}>{INPUTS_HINT_PANEL}</p>
      <p><button type="button" className={styles.linkButton} onClick={onText}>Edit parameters in Text.</button></p>
      <dl>
        {graph.parameters.map((p) => {
          const parts = useParts(graph, uses.get(p.name) ?? { reads: [], agentOf: [], commandOf: [], testedBy: [] });
          return (
            <Fragment key={p.name}>
              <dt>{p.name}</dt>
              <dd>
                {p.kind}{defaultText(p)} ·{' '}
                {parts.length === 0 ? 'used by no block' : parts.map((part, i) => (
                  <Fragment key={part.verb}>
                    {i > 0 && '; '}
                    {part.verb}{' '}
                    {[...(part.every ? ['every stage'] : []), ...part.blocks].map((id, n) => (
                      <Fragment key={id}>
                        {n > 0 && ', '}
                        {part.every && n === 0 ? id : (
                          <button type="button" className={styles.problemButton} onClick={() => onOpen(id)}>{id}</button>
                        )}
                      </Fragment>
                    ))}
                  </Fragment>
                ))}
                {p.name === task && ' · the Task box at New run'}
              </dd>
            </Fragment>
          );
        })}
      </dl>
    </div>
  );
}

/** An agent's details, from E25 (api.md §13.7, §24.2): description, model, effort, tools, verdicts and prompt. */
function AgentDetails({ agent, onAdd }: { agent: AgentInfo; onAdd: (() => void) | null }) {
  return (
    <div className={styles.details}>
      {agent.problem && <p role="alert" className={styles.notice}><span aria-hidden="true">!</span> {agent.problem}</p>}
      {/* The same as dragging it, at the end: from the keyboard too. */}
      {onAdd && <button type="button" onClick={onAdd}>Add to pipeline</button>}
      {agent.description && <p>{agent.description}</p>}
      <dl>
        <dt>Model</dt>
        <dd>{agent.model ?? 'the default model'}</dd>
        <dt>Effort</dt>
        <dd>{agent.effort ?? 'default'}</dd>
        <dt>Tools</dt>
        <dd>{agent.tools === null ? 'all tools' : agent.tools.join(', ') || 'none'}</dd>
        {agent.verdicts.length > 0 && (
          <>
            <dt>Verdicts</dt>
            <dd>{agent.verdicts.join(', ')}</dd>
          </>
        )}
        <dt>File</dt>
        <dd>{agent.file ?? 'built in'}</dd>
      </dl>
      {agent.task && (
        <>
          <h3>Task</h3>
          <p>{agent.task}</p>
        </>
      )}
      {agent.prompt && (
        <>
          <h3>Prompt</h3>
          <Markdown text={agent.prompt} />
        </>
      )}
    </div>
  );
}

/** A block in edit mode: rename it, set a stage's agent; its inputs and problems. */
function BlockDetails({ block, graph, problems, agents, editable, version, agentTask, onEdit, onText, onStale }: {
  block: Block; graph: Graph; problems: string[]; agents: string[]; editable: boolean; version: string; agentTask: string | null;
  onEdit: (ops: EditOp[], renamed?: string) => Promise<void>;
  onText: (text: string, send: Send) => Promise<BoxSaved>;
  onStale: (stale: boolean) => void;
}) {
  const [newName, setNewName] = useState(block.name ?? '');
  /** A box's edit on its way: the boxes are off until it is answered, so a second click never sends a second op. */
  const [ticking, setTicking] = useState(false);
  const tick = (ops: EditOp[]) => {
    if (ticking) return;
    setTicking(true);
    void onEdit(ops).finally(() => setTicking(false));
  };
  // What it gets now, then under a line what it could get (getsBoxes).
  const { ticked, unticked } = getsBoxes(graph, block);
  const box = (b: GetsBox) => (
    <li key={b.from}>
      <label>
        <input
          type="checkbox" checked={b.checked} disabled={!editable || ticking}
          onChange={(ev) => tick([boxOp(b.from, block.id, ev.target.checked)])}
        />
        {b.label}
      </label>
    </li>
  );
  const performer = block.kind === 'stage' ? performerRef(block.performer) : null;
  const choices = performer === null || agents.includes(performer) ? agents : [performer, ...agents];
  const rename = () => {
    const to = newName.trim();
    if (to === block.id || !isName(to)) return;
    void onEdit([{ op: 'rename', block: block.id, name: to }], to);
  };
  return (
    <div className={styles.details}>
      {problems.length > 0 && (
        <ul className={styles.blockProblems}>
          {problems.map((p) => <li key={p}><span aria-hidden="true">!</span> {p}</li>)}
        </ul>
      )}
      {editable && (
        <form
          className={styles.field}
          onSubmit={(ev) => {
            ev.preventDefault();
            rename();
          }}
        >
          <label htmlFor="builder-name">Name</label>
          <span className={styles.row}>
            <input id="builder-name" value={newName} onChange={(ev) => setNewName(ev.target.value)} />
            <button type="submit" disabled={newName.trim() === block.id || !isName(newName.trim())}>Rename</button>
            <button type="button" onClick={() => void onEdit([{ op: 'remove', block: block.id }])}>Remove</button>
          </span>
        </form>
      )}
      {editable && block.kind === 'stage' && (
        <label className={styles.field}>
          <span>Agent</span>
          <select
            value={block.performer.name}
            onChange={(ev) => void onEdit([{ op: 'set-agent', block: block.id, agent: ev.target.value }])}
          >
            {choices.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
        </label>
      )}
      {!editable && performer !== null && <p>Agent: {performer}</p>}
      {editable && ownText(block) !== null && (
        <TaskBox
          label={block.kind === 'stage' ? 'Task' : block.kind === 'gate' ? 'Message' : 'Command'}
          text={ownText(block) ?? ''} version={version} placeholder={agentTask} save={onText} onStale={onStale}
        />
      )}
      {'inputs' in block && (
        <>
          <h3>This {kindWord(block)} gets</h3>
          {ticked.length > 0 && <ul className={styles.boxes}>{ticked.map(box)}</ul>}
          {ticked.length > 0 && unticked.length > 0 && <hr className={styles.divider} />}
          {unticked.length > 0 && <ul className={styles.boxes}>{unticked.map(box)}</ul>}
        </>
      )}
    </div>
  );
}
