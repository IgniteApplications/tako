// A run Claude conducts (api.md §34.4 to §34.8): one chat block, `conductor`, and each pipeline block's state inferred
// from that chat's stream. Pure; no React. Inferred states are display only: never events, never a status the log keeps.
import {
  isContainer, type Block, type BlockStatus, type BlockWaitingEvent, type Conductor, type Graph, type LiveMessage, type StageBlock,
  type TakoEvent,
} from './contract';
import { parseQuestions } from './parse';
import { QUESTION_TOOL } from './questions';
import { BLOCK_ICON } from './labels';
import { stageBlocks } from './start';
import { subagentSign, type SubagentCard } from './subagents';

/** What Claude conducting means, in api.md §34.6's words: under the switch and on every conducted run. */
export const CONDUCTS_WORDS = 'Claude decides the order. Stage states are inferred from its agent calls.';

/** The one block of a conducted run (api.md §34.4). A keyword, so no stage can have this id. */
export const CONDUCTOR = 'conductor';

/** Who conducts the run, from its run-started; before it starts, null. */
export function conductorOf(events: readonly TakoEvent[]): Conductor | null {
  const started = events.find((e) => e.type === 'run-started');
  return started?.type === 'run-started' ? started.conductor ?? 'tako' : null;
}

/** A run Claude conducts from the UI (api.md §34.4). An imported run says `session` too, but has its calls as blocks
 *  (api.md §8): it is drawn as recorded. */
export function isConducted(events: readonly TakoEvent[]): boolean {
  const started = events.find((e) => e.type === 'run-started');
  return started?.type === 'run-started' && started.conductor === 'session' && started.imported === undefined;
}

/** A stage's inline agent (api.md §34.5): `stage-<id>`, a `/` in a used pipeline's id becoming `-`. */
export const stageAgent = (id: string): string => `stage-${id.replaceAll('/', '-')}`;

/** The pipeline with the conductor's chat as one more stage, so the events fold as for any chat (its turns, waits and
 *  cost) and its panel opens as a stage's. Never drawn on the canvas: the canvas draws the pipeline (`graph`). */
export function withConductor(graph: Graph): Graph {
  const conductor: StageBlock = {
    id: CONDUCTOR, kind: 'stage', name: CONDUCTOR, line: graph.line, optional: false, interactive: true,
    performer: { kind: 'agent', name: 'claude', project: null }, inputs: [], task: null, when: null,
  };
  return { ...graph, blocks: [conductor, ...graph.blocks] };
}

/** What a conducted start needs, refused in the server's words (api.md §34.4); null: it can start. `stages`: a model
 *  chosen per stage or for all (the run's one session takes neither); `budget`: one is set. */
export function conductRefusal(graph: Graph, choices: { stages: boolean; budget: boolean }): string | null {
  if (graph.pipeline === 'solo') return 'Just Claude is already one session; there is nothing to conduct.';
  const stages = stageBlocks(graph);
  const talks = stages.find((b) => b.interactive && !b.optional);
  if (talks) return `interactive stage ${talks.name ?? talks.id} needs Tako as conductor. In a conducted run you talk to the conductor instead.`;
  const byAgent = new Map<string, string>();
  for (const b of stages) {
    const name = stageAgent(b.id);
    const other = byAgent.get(name);
    if (other !== undefined) return `Stages ${other} and ${b.id} both become agent ${name}; rename one.`;
    byAgent.set(name, b.id);
  }
  return choicesRefusal(choices);
}

/** The run's choices a conducted start cannot take (api.md §34.4), in the server's words; null: none. */
export function choicesRefusal(choices: { stages: boolean; budget: boolean }): string | null {
  if (choices.stages) return 'Claude conducts one session: pick one model and effort for the run.';
  if (choices.budget) return 'A budget needs Tako as conductor; the session\'s cost shows live.';
  return null;
}

/** A pipeline block's state, inferred from the conductor's stream (api.md §34.6). `status`: the nearest block state, for
 *  the card's colour; `sign` and `word` say it. `exact`: from an event (a skip), so not drawn dashed. `card`: the call a
 *  click opens. `round`: two or more calls of a stage, or a loop's most. */
export interface Inferred {
  status: BlockStatus;
  sign: string;
  word: string;
  exact: boolean;
  round: number | null;
  card: SubagentCard | null;
  /** Drawn in a neutral colour, not the state's: a `run` block that ran (no pass or fail is known). */
  neutral?: boolean;
  /** A gate that waits: the conductor's open question and its text, which Approve and Reject on the gate card answer. */
  ask: { wait: BlockWaitingEvent; question: string } | null;
}

export interface InferInput {
  graph: Graph;
  events: readonly TakoEvent[];
  /** The conductor's subagent cards (subagents.ts), every call. */
  cards: readonly SubagentCard[];
  /** The conductor's E12 messages, for the main thread's `Bash` parts (`run` blocks). */
  messages: readonly LiveMessage[];
  /** The run's parameter values: the agent or command a parameter stands for. */
  values: ReadonlyMap<string, string>;
  /** The conductor's open wait, from the fold. */
  wait: BlockWaitingEvent | null;
}

const performerOf = (b: StageBlock, values: ReadonlyMap<string, string>): string =>
  b.performer.kind === 'parameter' ? values.get(b.performer.name) ?? b.performer.name : b.performer.name;

/** Whether the session has its stage agents (api.md §34.5): every run Tako conducts writes `conductor.md` and registers
 *  one `stage-<id>` per stage, so a call is a stage's exactly by its name. Without (older sessions), by the stage's agent.
 *  From the run, not from the calls seen so far: a state and the "not in the pipeline" mark never flip as calls come. */
export function hasStageAgents(events: readonly TakoEvent[]): boolean {
  const started = events.find((e) => e.type === 'run-started');
  return started?.type === 'run-started' && started.conductorPrompt !== undefined;
}

/** Which stage each top-level call is for. `exact` (hasStageAgents): by `stage-<id>`. Else each call of a stage's own
 *  agent goes to the first stage in pipeline order with that agent and no call yet (once all have one, to the first). */
export function callsByStage(
  graph: Graph, cards: readonly SubagentCard[], values: ReadonlyMap<string, string>, exact: boolean,
): Map<string, SubagentCard[]> {
  const stages = stageBlocks(graph);
  const top = cards.filter((c) => c.parent === null);
  const out = new Map<string, SubagentCard[]>(stages.map((b) => [b.id, []]));
  for (const c of top) {
    const mine = exact
      ? stages.find((b) => stageAgent(b.id) === c.agent)
      : (() => {
          const same = stages.filter((b) => performerOf(b, values) === c.agent);
          return same.find((b) => out.get(b.id)?.length === 0) ?? same[0];
        })();
    if (mine) out.get(mine.id)?.push(c);
  }
  return out;
}

/** Whether a top-level call's agent belongs to the pipeline: a stage agent, or (`exact` false) a stage's own agent. */
export function inPipeline(graph: Graph, values: ReadonlyMap<string, string>, exact: boolean): (agent: string | null) => boolean {
  const names = new Set(stageBlocks(graph).map((b) => (exact ? stageAgent(b.id) : performerOf(b, values))));
  return (agent) => agent !== null && names.has(agent);
}

/** The gate's question (api.md §34.5): the text of an AskUserQuestion question that begins `G: `; null: not the gate's. */
function gateQuestion(e: BlockWaitingEvent, gate: string): string | null {
  if (e.reason !== 'tool' || e.tool !== QUESTION_TOOL) return null;
  return (parseQuestions(e.input) ?? []).find((q) => q.question.startsWith(`${gate}: `))?.question ?? null;
}

const shown = (status: BlockStatus, sign: string, word: string, round: number | null = null, card: SubagentCard | null = null): Inferred =>
  ({ status, sign, word: `${word} · inferred`, exact: false, round, card, ask: null });

function fromCard(card: SubagentCard, round: number | null): Inferred {
  const { sign, word } = subagentSign(card);
  const status: BlockStatus = card.status === 'asks' ? 'waiting'
    : card.status === 'running' || card.status === 'starting' ? 'running'
    : card.status === 'stopped' ? 'stopped' : 'done';
  return shown(status, sign, word, round, card);
}

/** As the fold's containers: waiting if a child waits, running if one runs, stopped if one was stopped (never done: a
 *  stopped call did not finish), done when all are done or skipped. */
function containerStatus(children: BlockStatus[]): BlockStatus {
  if (children.includes('waiting')) return 'waiting';
  if (children.includes('running')) return 'running';
  if (children.includes('stopped')) return 'stopped';
  if (children.length > 0 && children.every((s) => s === 'done' || s === 'skipped')) return 'done';
  return 'pending';
}

/** Every pipeline block's inferred state (api.md §34.6), and a skipped one's exact one. */
export function inferStates({ graph, events, cards, messages, values, wait }: InferInput): Map<string, Inferred> {
  const out = new Map<string, Inferred>();
  const skipped = new Set(events.flatMap((e) => (e.type === 'block-skipped' ? [e.block] : [])));
  const calls = callsByStage(graph, cards, values, hasStageAgents(events));
  const conductorWaits = events.filter((e): e is BlockWaitingEvent => e.type === 'block-waiting' && e.block === CONDUCTOR);
  const answers = new Map(events.flatMap((e) => (e.type === 'human-answered' && e.block === CONDUCTOR ? [[e.waiting, e]] : [])));
  const bash = messages.flatMap((m) => ('subagent' in m || !('parts' in m) ? [] : m.parts))
    .flatMap((p) => ('tool' in p && p.tool === 'Bash' ? [p.about ?? ''] : []));

  const visit = (b: Block): Inferred => {
    const state = ((): Inferred => {
      if (skipped.has(b.id)) return { status: 'skipped', sign: BLOCK_ICON.skipped, word: 'skipped', exact: true, round: null, card: null, ask: null };
      if (isContainer(b)) {
        const kids = b.children.map(visit);
        const status = containerStatus(kids.map((k) => k.status));
        const round = b.kind === 'loop' ? Math.max(0, ...b.children.map((c) => calls.get(c.id)?.length ?? 0)) : 0;
        return shown(status, BLOCK_ICON[status], status, round > 0 ? round : null);
      }
      if (b.kind === 'stage') {
        const mine = calls.get(b.id) ?? [];
        const last = mine.at(-1);
        return last ? fromCard(last, mine.length >= 2 ? mine.length : null) : shown('pending', BLOCK_ICON.pending, 'pending');
      }
      if (b.kind === 'gate') {
        const asked = conductorWaits.filter((e) => gateQuestion(e, b.id) !== null).at(-1);
        if (!asked) return shown('pending', BLOCK_ICON.pending, 'pending');
        if (wait?.seq === asked.seq) {
          return { ...shown('waiting', BLOCK_ICON.waiting, 'waits for you'), ask: { wait: asked, question: gateQuestion(asked, b.id) ?? '' } };
        }
        const answer = answers.get(asked.seq);
        if (!answer) return shown('stopped', BLOCK_ICON.stopped, 'not answered');
        // The gate's own question: an Approve to another question in the same call is not this gate's.
        const picked = [answer.answers?.[gateQuestion(asked, b.id) ?? ''] ?? []].flat();
        // Your own answer, an event: said as it is, not inferred.
        const approved = answer.choice === 'allow' && picked.includes('Approve');
        return { status: 'done', sign: approved ? BLOCK_ICON.done : '✕', word: approved ? 'approved' : 'rejected', exact: true, round: null, card: null, ask: null };
      }
      const command = b.command.kind === 'text' ? b.command.value : values.get(b.command.name) ?? b.command.name;
      // Ran, nothing more: E12 sends no tool results, so no pass or fail, and no done-green.
      return bash.some((about) => about.startsWith(command))
        ? { ...shown('done', '•', 'ran'), neutral: true } : shown('pending', BLOCK_ICON.pending, 'pending');
    })();
    out.set(b.id, state);
    return state;
  };
  graph.blocks.forEach(visit);
  return out;
}
