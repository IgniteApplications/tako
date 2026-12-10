import { Fragment, useEffect, useLayoutEffect, useRef, useState, type FormEvent, useContext } from 'react';
import type {
  AnswerMore, Answers, BlockFileKind, BlockWaitingEvent, ChatBody, ChatMode, Choice, LiveMessage, TakoEvent,
} from './contract';
import type { BlockView } from './fold';
import { chatOf, toolAbout, type Ask, type ChatItem } from './chat';
import { isImageName } from './attachments';
import { ATTACH_HINT, AttachButton, AttachedList, useAttachments, withoutPasted } from './AttachedFiles';
import { Badge } from './Badge';
import type { Repo } from './alsoProjects';
import { DiffTargetContext, DiffText } from './DiffText';
import { CommentsContext, type CommentsApi, type DraftStore } from './DiffComments';
import { commentCount, formatComments, type LineComment } from './comments';
import { Markdown } from './Markdown';
import { QuestionCard } from './QuestionCard';
import { QUESTION_TOOL } from './questions';
import { parseQuestions } from './parse';
import { formatCost, formatDuration } from './labels';
import { subagentNumbers, subagentSign, type SubagentCard } from './subagents';
import { elapsedSeconds } from './card';
import { EFFORT_ASKED, SWITCH_NOTE, modelForm, unknownModel } from './models';
import { startsRound } from './ownStatus';
import { EffortPicker, ModelPicker } from './ModelPickers';
import { AccountPicker, AccountsContext, useAccounts, useChatAccount } from './AccountPicker';
import { accountName, chatAccount, switchNote } from './accounts';
import { useSnippetHub, useSnippetPicker } from './useSnippetPicker';
import { SaveAsSnippet } from './SnippetsView';
import snippetStyles from './Snippets.module.css';
import styles from './Chat.module.css';
import diffStyles from './DetailPanel.module.css';

/** E12 for one execution, from `after` on. Returns a stop function. */
export type OpenLiveText = (after: number, onMessage: (m: LiveMessage) => void) => () => void;
/** E9, E10 for one execution; with `turn`, that turn's diff (E10 `?turn=N`); with `project`, the diff of a multi-repo
 *  chat's other tree (`?project=<handle>`, api.md §19.6). Null when there is none. */
export type LoadFile = (block: string, exec: number, kind: BlockFileKind, turn?: number, project?: string) => Promise<string | null>;

export const MODE_LABEL: Record<ChatMode, string> = { manual: 'Manual', acceptEdits: 'Accept edits', plan: 'Plan' };
const PLAN_TOOL = 'ExitPlanMode';

/** How close to the bottom still counts as "at the bottom", in pixels. */
const NEAR = 8;
/** How much of a file Claude asks to write shows before "Show all". */
const PREVIEW_LINES = 40;

/** Paths as the repository sees them: `root/` taken out wherever it appears. */
export function relativeTo(root: string | null, text: string): string {
  return root ? text.split(`${root.replace(/\/+$/, '')}/`).join('') : text;
}

/** The user is writing in a text box (it has the focus and some text): a prompt must not take the focus from it.
 *  An empty box that merely has the focus gives it up, so Enter allows. */
function typing(): boolean {
  const a = document.activeElement;
  const box = a instanceof HTMLTextAreaElement || (a instanceof HTMLInputElement && a.type === 'text') ? a : null;
  return box !== null && box.value.trim() !== '';
}

export interface ChatViewProps {
  block: string;
  exec: number;
  events: readonly TakoEvent[];
  view: BlockView;
  /** Turn 1's message when its block-started has none: a `solo` chat's task. */
  firstMessage: string | null;
  open: OpenLiveText;
  /** Changes at every turn's start and end: E12 is opened again after the last message it has. */
  reopen: number;
  loadFile: LoadFile;
  /** E18: where an attachment is served; null when it cannot be shown. */
  attachmentUrl: (name: string) => string | null;
  /** The seq of the wait whose answer is on its way: its buttons stay disabled. */
  sentFor: number | null;
  /** The finished stage can be continued as a chat (E16). */
  canContinue: boolean;
  /** The project's folder: tool lines show paths relative to it. */
  root: string | null;
  /** A multi-repo chat's repos, home first, named for its "Changes" (api.md §19.7). Absent: read from the log. */
  repos?: readonly Repo[];
  /** The message typed and not sent yet, kept by the caller while the run's tab is open: switching tabs never loses it. */
  unsent?: string;
  onUnsent?: (text: string) => void;
  onAnswer: (choice: Choice, wait: BlockWaitingEvent, more?: AnswerMore) => Promise<boolean>;
  onContinue: (body: ChatBody) => Promise<boolean>;
  onInterrupt: () => Promise<boolean>;
  /** Every live message it holds, each time one arrives: the canvas's child lines read the panel's stream, never a
   *  second one (api.md §25.7). */
  onMessages?: (messages: readonly LiveMessage[]) => void;
  /** Scroll to this subagent's card (null: the first card) and mark it for 2 seconds; `at` tells two clicks apart. */
  showCard?: { subagent: string | null; at: number } | null;
  /** A conducted run's gates (api.md §34.6): a question that begins `G: ` offers only Approve and Reject. */
  gates?: readonly string[];
  /** Bring the open question into view; changes on each ask (a gate's chip clicked). */
  showAsk?: number;
  /** Comments on the chat's diffs, not sent yet; absent: the diffs take none. */
  comments?: DraftStore | null;
  /** The run's worktree was merged or discarded: E16 is refused (api.md §10.4). */
  gone?: 'merged' | 'discarded' | null;
  /** Open the message box at once (Continue chatting after a merge, api.md §42.8). */
  compose?: boolean;
  /** The stage's tree was merged: continuing starts this round (api.md §42.7), and the buttons say so. */
  startsRound?: number | null;
}

/** Every message of the execution's live text, in order; a reconnect never repeats one. */
function useLiveMessages(open: OpenLiveText, reopen: number): LiveMessage[] {
  const [messages, setMessages] = useState<LiveMessage[]>([]);
  const last = useRef(0);
  useEffect(
    () =>
      open(last.current, (m) => {
        if (m.id <= last.current) return;
        last.current = m.id;
        setMessages((have) => [...have, m]);
      }),
    [open, reopen],
  );
  return messages;
}

/** A file loaded when shown: undefined while loading. */
function useFile(load: LoadFile, block: string, exec: number, kind: BlockFileKind, turn: number | undefined, on: boolean, project?: string) {
  const [file, setFile] = useState<{ text: string | null; error: string | null } | undefined>(undefined);
  useEffect(() => {
    if (!on) return;
    let live = true;
    load(block, exec, kind, turn, project).then(
      (text) => live && setFile({ text, error: null }),
      (err: unknown) => live && setFile({ text: null, error: err instanceof Error ? err.message : String(err) }),
    );
    return () => {
      live = false;
    };
  }, [load, block, exec, kind, turn, on, project]);
  return file;
}

/** The diff of one turn, or of the whole execution, of one tree. A multi-repo chat's is headed by its repo. */
function ChangesShown({ load, block, exec, turn, repo, many, scrollTo }: {
  load: LoadFile; block: string; exec: number; turn?: number; repo: Repo; many: boolean;
  /** Opened by a Files "changed by" line: scrolled to this file instead. */
  scrollTo: { path: string; at: number } | null;
}) {
  const file = useFile(load, block, exec, 'diff', turn, true, repo.project ?? undefined);
  // An opened diff scrolls into view: it opens below the line clicked, often under the message box.
  const shown = useRef<HTMLDivElement>(null);
  const loaded = file !== undefined;
  const toFile = scrollTo !== null;
  useEffect(() => {
    if (loaded && !toFile) shown.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, [loaded, toFile]);
  if (!file) return null;
  return (
    <div ref={shown} data-changes {...(many ? { role: 'region', 'aria-label': `Changes in ${repo.label}` } : {})}>
      {many && <p className={styles.changesRepo}><Badge name={repo.name} /> {repo.label}</p>}
      {file.error !== null ? <p role="alert" className={styles.problem}>{file.error}</p>
      : file.text === null ? <p className={styles.muted}>No changes recorded for this turn.</p>
      : <DiffText text={file.text} id={`${block}/${exec}/${turn ?? 'all'}/${repo.project ?? ''}`} repo={many ? repo.label : undefined} scrollTo={scrollTo} />}
    </div>
  );
}

/** The repos of a chat, home first: as the caller names them, else from run-started `projects` (api.md §19.2), the
 *  home tree unnamed. */
function reposOf(events: readonly TakoEvent[], given: readonly Repo[] | undefined): Repo[] {
  if (given && given.length > 0) return [...given];
  const started = events.find((e) => e.type === 'run-started');
  const others = started?.type === 'run-started' && started.projects ? Object.keys(started.projects) : [];
  return [{ project: null, label: 'home', name: 'home' }, ...others.map((h) => ({ project: h, label: h, name: h }))];
}

/** "Changes" per tree, one shown at a time: one repo, "Changes"; several, "Changes in <repo>" each, home first
 *  (api.md §19.6, §19.7). The open one is pressed; a second click closes it. */
function TreeChanges({ load, block, exec, turn, events, repos }: {
  load: LoadFile; block: string; exec: number; turn?: number; events: readonly TakoEvent[]; repos?: readonly Repo[];
}) {
  const all = reposOf(events, repos);
  // A Files "changed by" line naming this turn (or, with no turn, this execution) opens its tree's diff.
  const target = useContext(DiffTargetContext);
  const mine = target !== null && target.block === block && target.exec === exec && target.turn === (turn ?? null) ? target : null;
  const repoOf = (t: { project: string | null }) => Math.max(all.findIndex((r) => r.project === t.project), 0);
  const [open, setOpen] = useState<number | null>(mine === null ? null : repoOf(mine));
  const mineAt = mine?.at ?? null;
  useEffect(() => {
    if (mine !== null) setOpen(repoOf(mine));
  }, [mineAt]);
  const many = all.length > 1;
  const shown = open === null ? null : all[open] ?? null;
  return (
    <>
      {all.map((r, i) => (
        <Fragment key={r.project ?? ''}>
          {i > 0 && ' · '}
          <button
            type="button"
            className={`${styles.link} ${open === i ? styles.linkOn : ''}`}
            aria-pressed={open === i}
            onClick={() => setOpen((o) => (o === i ? null : i))}
          >
            {many ? `Changes in ${r.label}` : 'Changes'}
          </button>
        </Fragment>
      ))}
      {shown && (
        <ChangesShown
          key={shown.project ?? ''} load={load} block={block} exec={exec} turn={turn} repo={shown} many={many}
          scrollTo={mine !== null && shown.project === mine.project ? mine : null}
        />
      )}
    </>
  );
}

/** What a Write would put in its file: the first lines, all of them on request. */
function FilePreview({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  const lines = text.split('\n');
  const shown = all ? lines : lines.slice(0, PREVIEW_LINES);
  return (
    <div className={styles.preview}>
      <pre aria-label="File content">{shown.join('\n')}</pre>
      {lines.length > PREVIEW_LINES && (
        <button type="button" className={styles.link} onClick={() => setAll((a) => !a)}>
          {all ? 'Show less' : `Show all ${lines.length} lines`}
        </button>
      )}
    </div>
  );
}

/** What an Edit would change: the old text as - lines, the new as + lines. The signs say it; colour repeats them. */
function EditDiff({ before, after }: { before: string; after: string }) {
  return (
    <pre className={diffStyles.diff} aria-label="Change" data-diff>
      {before.split('\n').map((l, i) => <span key={`d${i}`} className={diffStyles.del}>-{l}{'\n'}</span>)}
      {after.split('\n').map((l, i) => <span key={`a${i}`} className={diffStyles.add}>+{l}{'\n'}</span>)}
    </pre>
  );
}

/** What a tool request would do, from its input (api.md §10.1): a Write's content, an Edit's change. A Bash command
 *  is already on the tool's line. */
function ToolInput({ wait }: { wait: BlockWaitingEvent }) {
  const input = wait.input ?? {};
  const str = (k: string) => (typeof input[k] === 'string' ? (input[k] as string) : null);
  if (wait.tool === 'Write' && str('content') !== null) return <FilePreview text={str('content') ?? ''} />;
  if (wait.tool === 'Edit' && str('old_string') !== null && str('new_string') !== null) {
    return <EditDiff before={str('old_string') ?? ''} after={str('new_string') ?? ''} />;
  }
  return null;
}

/** How long a card shown from the canvas stays marked (api.md §25.7). */
const MARK_MS = 2000;

const ANSWERED: Partial<Record<Choice, string>> = { allow: 'you allowed it', always: 'you allowed it always', deny: 'you denied it' };

/** A permission prompt on its tool's line: Allow / Always / Deny, or for a plan Approve plan / Keep planning,
 *  with an optional message for Claude when denying. */
function AskLine({ ask, sent, onChoose }: {
  ask: Ask; sent: boolean; onChoose: (choice: Choice, wait: BlockWaitingEvent, text: string) => void;
}) {
  const [text, setText] = useState('');
  const { wait, answer } = ask;
  const plan = wait.tool === PLAN_TOOL;
  if (answer) {
    return (
      <span className={styles.answered}>
        {' '}— {plan ? (answer.choice === 'allow' ? 'you approved the plan' : 'you kept planning') : ANSWERED[answer.choice] ?? answer.choice}
        {answer.text ? `: ${answer.text}` : ''}
      </span>
    );
  }
  const label = (c: Choice) => (plan ? (c === 'allow' ? 'Approve plan' : c === 'deny' ? 'Keep planning' : c) : c === 'allow' ? 'Allow' : c === 'always' ? 'Always' : 'Deny');
  return (
    <div className={styles.ask} role="group" aria-label={plan ? 'Plan for approval' : `${asker(wait)} asks to run ${wait.tool ?? 'a tool'}`} data-ask-open>
      {plan ? (wait.text && <Markdown text={wait.text} />) : wait.text && <p className={styles.askText}>{wait.text}</p>}
      {!plan && <ToolInput wait={wait} />}
      <div className={styles.askChoices}>
        {wait.choices.map((c) => (
          <button key={c} type="button" data-choice disabled={sent} onClick={() => onChoose(c, wait, text.trim())}>{label(c)}</button>
        ))}
      </div>
      {wait.choices.includes('deny') && (
        <input
          type="text"
          value={text}
          onChange={(ev) => setText(ev.target.value)}
          aria-label="What Claude should do instead (optional)"
          placeholder="What Claude should do instead (optional)"
        />
      )}
    </div>
  );
}

/** Who asks: Claude, or the subagent the request came from (api.md §25.4). */
function asker(wait: BlockWaitingEvent): string {
  return wait.subagent === undefined ? 'Claude' : wait.subagentType ?? 'A subagent';
}

/** A subagent as a card (api.md §25.3): name, job (a click shows the prompt it was given), status as sign and word,
 *  its tool calls folded into one line, its messages whole, its permission request, its summary and numbers. */
function SubagentView({ card, root, marked, sent, onChoose }: {
  card: SubagentCard; root: string | null; marked: boolean; sent: boolean;
  onChoose: (choice: Choice, wait: BlockWaitingEvent, text: string) => void;
}) {
  const [toolsOpen, setToolsOpen] = useState(false);
  const [promptOpen, setPromptOpen] = useState(false);
  const { sign, word } = subagentSign(card);
  const tools = card.parts.flatMap((p) => ('tool' in p ? [p] : []));
  const numbers = subagentNumbers(card);
  const name = card.agent ?? 'Agent';
  return (
    <li
      className={`${styles.subagent} ${card.status === 'asks' ? styles.asking : ''} ${marked ? styles.marked : ''}`}
      aria-label={`Subagent ${name}`}
      data-subagent={card.key}
      data-status={card.status}
    >
      <p className={styles.subHead}>
        <span className={styles.toolName}>{name}</span>
        {card.job !== null && (
          <>
            {' · '}
            {card.prompt === null ? <span>{card.job}</span> : (
              <button type="button" className={styles.link} aria-expanded={promptOpen} onClick={() => setPromptOpen((o) => !o)}>{card.job}</button>
            )}
          </>
        )}
        {' · '}
        <span className={styles.subStatus}><span aria-hidden="true">{sign}</span> {word}</span>
        {card.status === 'running' && card.doing !== null && <span className={styles.muted}> · {card.doing}</span>}
      </p>
      {promptOpen && card.prompt !== null && <pre className={styles.subPrompt} aria-label="Prompt">{card.prompt}</pre>}
      {tools.length > 0 && (
        <>
          <button type="button" className={styles.link} aria-expanded={toolsOpen} onClick={() => setToolsOpen((o) => !o)}>
            <span aria-hidden="true">{toolsOpen ? '▾' : '▸'}</span> {tools.length} {tools.length === 1 ? 'tool call' : 'tool calls'}
          </button>
          {toolsOpen && (
            <ul className={styles.subTools}>
              {tools.map((t, i) => (
                <li key={i} className={styles.tool}>
                  <span className={styles.toolName}>{t.tool}</span>
                  {t.about !== undefined && <span className={styles.about}> {relativeTo(root, t.about)}</span>}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {card.parts.map((p, i) => ('text' in p ? <div key={i} className={styles.claude}><Markdown text={p.text} /></div> : null))}
      {card.ask && card.ask.tool !== QUESTION_TOOL && (
        <div className={styles.tool}>
          <span className={styles.toolName}>{card.ask.tool}</span>
          {toolAbout(card.ask.tool ?? '', card.ask.input) !== null && <span className={styles.about}> {relativeTo(root, toolAbout(card.ask.tool ?? '', card.ask.input) ?? '')}</span>}
          <AskLine ask={{ wait: card.ask, answer: null }} sent={sent} onChoose={onChoose} />
        </div>
      )}
      {card.summary !== null && <p className={styles.subSummary}>Summary: {card.summary}</p>}
      {numbers !== '' && <p className={styles.muted}>{numbers}</p>}
    </li>
  );
}

function Item({ item, props, sentFor, onChoose, onAnswers, marked }: {
  item: ChatItem; props: ChatViewProps; sentFor: number | null; onChoose: (choice: Choice, wait: BlockWaitingEvent, text: string) => void;
  onAnswers: (answers: Answers, wait: BlockWaitingEvent) => void; marked: string | null;
}) {
  const { block, exec, loadFile, attachmentUrl, root } = props;
  /** Every account, to name one (api.md §45.8); never its id when a name is known. */
  const allAccounts = useContext(AccountsContext);
  switch (item.kind) {
    case 'you':
      if (item.text === null && item.attachments.length === 0) return null;
      return (
        <li className={styles.you} aria-label="You" data-message>
          {item.text !== null && <p>{item.text}</p>}
          {item.attachments.length > 0 && (
            <ul className={styles.sentFiles} aria-label="Attachments">
              {item.attachments.map((name) => {
                const url = attachmentUrl(name);
                return (
                  <li key={name}>
                    {url !== null && isImageName(name) ? <img src={url} alt={name} /> : <span>{name}</span>}
                  </li>
                );
              })}
            </ul>
          )}
        </li>
      );
    case 'claude':
      return (
        <li className={`${styles.claude} ${item.draft ? styles.draft : ''}`} aria-label="Claude" data-message>
          <Markdown text={item.text} />
        </li>
      );
    case 'tool': {
      const questions = item.ask?.wait.tool === QUESTION_TOOL ? parseQuestions(item.ask.wait.input) : null;
      if (item.ask && questions) {
        return (
          <li className={item.ask.answer ? styles.tool : styles.asking}>
            <QuestionCard
              ask={item.ask}
              questions={questions}
              gate={questions.length === 1 && (props.gates ?? []).some((g) => questions[0].question.startsWith(`${g}: `))}
              sent={item.ask.wait.seq === sentFor}
              onSend={onAnswers}
              onDeny={(text, wait) => onChoose('deny', wait, text)}
            />
          </li>
        );
      }
      return (
        <li className={`${styles.tool} ${item.ask && !item.ask.answer ? styles.asking : ''}`}>
          {item.ask?.wait.subagent !== undefined && <><span className={styles.toolName}>{asker(item.ask.wait)}</span> asks to run{' '}</>}
          <span className={styles.toolName}>{item.tool}</span>
          {item.about !== null && <span className={styles.about}> {relativeTo(root, item.about)}</span>}
          {item.ask && <AskLine ask={item.ask} sent={item.ask.wait.seq === sentFor} onChoose={onChoose} />}
        </li>
      );
    }
    case 'subagent':
      return (
        <SubagentView
          card={item.card}
          root={root}
          marked={marked === item.card.key}
          sent={item.card.ask !== null && item.card.ask.seq === sentFor}
          onChoose={onChoose}
        />
      );
    case 'turn-end':
      return (
        <li className={styles.turnEnd}>
          {item.text !== null && <p className={styles.problem}>{item.text}</p>}
          <span>
            Turn {item.turn}
            {item.duration !== null && ` · ${formatDuration(item.duration)}`}
            {item.cost !== null && ` · ${formatCost(item.cost)}`}
            {item.model !== null && ` · ${item.model}`}
            {item.account !== null && ` · on ${accountName(allAccounts ?? [], item.account)}`}
          </span>{' '}
          <TreeChanges load={loadFile} block={block} exec={exec} turn={item.turn} events={props.events} repos={props.repos} />
        </li>
      );
    case 'note':
      return <li className={styles.note}>{item.text}</li>;
    case 'not-moved':
      return (
        <li className={styles.note}>
          The conversation could not move to {accountName(allAccounts ?? [], item.account)}; Claude started fresh with a recap
        </li>
      );
    case 'done':
      return (
        <li className={styles.turnEnd}>
          <span>
            <span aria-hidden="true">✓</span> Done{item.verdict !== null && ` · ${item.verdict}`}
            {item.duration !== null && ` · ${formatDuration(item.duration)}`}
          </span>{' '}
          <TreeChanges load={loadFile} block={block} exec={exec} events={props.events} repos={props.repos} />
        </li>
      );
  }
}

/** " for 27s" after "Claude is working…": the time since the turn began, ticking every second. */
function WorkingFor({ since }: { since: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <span className={styles.since}> for {formatDuration(elapsedSeconds(since, now))}</span>;
}

/** A stage as a conversation (api.md §10.6): your messages, Claude's answers streaming in, tools as small lines with
 *  their permission prompts, each turn's cost and changes. Below, while the chat is open: the message box (Enter sends,
 *  Shift+Enter is a new line; paste or drop files), the mode, Stop and Done. Follows the newest line unless scrolled up. */
export function ChatView(props: ChatViewProps) {
  const { block, exec, events, view, firstMessage, open, reopen, loadFile, sentFor, canContinue, unsent, onUnsent, onAnswer, onContinue, onInterrupt } = props;
  const messages = useLiveMessages(open, reopen);
  const chat = chatOf(events, block, exec, messages, firstMessage);
  const giveMessages = useRef(props.onMessages);
  useEffect(() => {
    giveMessages.current = props.onMessages;
  });
  useEffect(() => giveMessages.current?.(messages), [messages]);
  // A finished stage whose live text holds no answer: its output is the last answer.
  const output = useFile(loadFile, block, exec, 'output', undefined, view.status === 'done' && !chat.answered);
  const items = [...chat.items];
  if (output?.text?.trim()) {
    const at = items.findIndex((i) => i.kind === 'done');
    items.splice(at === -1 ? items.length : at, 0, { kind: 'claude', key: 'output', text: output.text, draft: false });
  }

  // Comments on the diffs (research idea #1) go with the message box's Send: on a turn wait in the answer (E5), on a
  // finished stage they continue it as a chat (E16). Only this execution's: an earlier one's have no line shown.
  const { comments, gone = null } = props;
  const thisExec = (list: readonly LineComment[]) => list.filter((c) => c.where.startsWith(`${block}/${exec}/`));
  const drafted = thisExec(comments?.drafts.comments ?? []).length;
  const [continuingAsked, setContinuing] = useState(props.compose === true);
  /** A finished stage with comments: the message box is there to send them (E16), no extra click. */
  const continuing = continuingAsked || (drafted > 0 && !view.chat && view.status === 'done' && canContinue);
  /** Claude's questions are open: the card is the one way to answer, so the message box steps aside (api.md §10.7). */
  const questionOpen = view.wait?.reason === 'tool' && view.wait.tool === QUESTION_TOOL && parseQuestions(view.wait.input) !== null;
  const composing = (view.chat || continuing) && !questionOpen;
  const wait = view.wait;
  const turnWait = wait?.reason === 'turn' ? wait : null;
  const working = view.chat && (view.status === 'running' || wait?.reason === 'tool');
  /** Claude waits on a permission or a plan: it is the user's move, not Claude's work. */
  const asking = wait?.reason === 'tool' ? wait : null;

  const [chosenMode, setChosenMode] = useState<ChatMode | null>(null);
  const mode = chosenMode ?? chat.mode;
  /** The mode goes out with the next answer that may carry one, only when it changed (api.md §10.1). */
  const modeMore = (): { mode?: ChatMode } => (chosenMode !== null && chosenMode !== chat.mode ? { mode: chosenMode } : {});

  /** Model and effort for the next message (api.md §24.2): undefined keeps the chat's current one; they hold after it. */
  const [chosenModel, setChosenModel] = useState<string | undefined>(undefined);
  const [chosenEffort, setChosenEffort] = useState<string | null | undefined>(undefined);
  /** Counts messages sent: the pickers start again from the chat's values after each. */
  const [sentCount, setSentCount] = useState(0);
  const asked = view.asked;
  const modelMore = (): { model?: string; effort?: string | null } => ({
    ...(chosenModel !== undefined && chosenModel !== asked?.model && modelForm(chosenModel) ? { model: chosenModel } : {}),
    ...(chosenEffort !== undefined && (asked === null || chosenEffort !== asked.effort) ? { effort: chosenEffort } : {}),
  });
  const switching = Object.keys(modelMore()).length > 0;
  const badModel = unknownModel(events, block, exec, asked?.model ?? null);
  /** The chat's account now (api.md §45.2 rows 2 to 4), and the one chosen for the next message (§45.8); with two or more
   *  accounts only. */
  const accounts = useAccounts();
  const { chosen: chosenAccount, choose: setChosenAccount, inHeader: accountInHeader } = useChatAccount(block);
  const currentAccount = chatAccount(events, block, undefined, exec);
  const accountMore = (): { account?: string } =>
    accounts && chosenAccount !== undefined && chosenAccount !== currentAccount ? { account: chosenAccount } : {};

  const [text, setText] = useState(unsent ?? '');
  // Handed back on every change, so the next mount (another tab and back) starts from it.
  const keepUnsent = useRef(onUnsent);
  useEffect(() => {
    keepUnsent.current = onUnsent;
  });
  useEffect(() => keepUnsent.current?.(text), [text]);
  const attach = useAttachments((pasted) => setText((t) => withoutPasted(t, pasted)));
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  /** `#` in the message box (api.md §39.5): snippets, and the commands the chat can run, in the run's tree. */
  const hub = useSnippetHub();
  const snippets = useSnippetPicker({ ref: input, value: text, setValue: setText, project: hub?.project ?? null, run: hub?.run ?? null, commands: true, place: 'chat' });

  /** Where Send goes now; `withComments`: comments go along (they may open a finished stage as a chat). */
  const destination = (withComments: boolean): 'continue' | 'answer' | null =>
    (continuingAsked || (withComments && view.status === 'done' && canContinue)) && !view.chat ? 'continue'
    : turnWait !== null && turnWait.choices.includes('answer') && turnWait.seq !== sentFor ? 'answer' : null;
  const canSend = !sending && (text.trim() !== '' || attach.files.length > 0 || drafted > 0) && destination(drafted > 0) !== null;

  /** Out of the caller's memory while on its way: the panel may be drawn anew (a chat fills the main area) before the answer. */
  const sent = (typed: string) => (ok: boolean) => {
    setSending(false);
    if (!ok) {
      keepUnsent.current?.(typed);
      return;
    }
    setText('');
    attach.clear();
    setChosenMode(null);
    setChosenModel(undefined);
    setChosenEffort(undefined);
    setChosenAccount(undefined);
    setSentCount((n) => n + 1);
    setContinuing(false);
  };
  /** The typed text, then the comments; read afresh, so Cmd+Enter in a comment box sends the one just added. The comments
   *  leave the drafts as they go, for every panel at once (no second send); refused, they come back. */
  const send = () => {
    const list = thisExec(comments?.current().comments ?? []);
    const files = attach.files.map((a) => a.file);
    const to = destination(list.length > 0);
    if (sending || to === null || (!text.trim() && files.length === 0 && list.length === 0)) return;
    const message = [text.trim(), list.length > 0 ? formatComments(list) : ''].filter((t) => t !== '').join('\n\n');
    const more = { ...(message ? { text: message } : {}), ...(files.length > 0 ? { attachments: files } : {}) };
    const taken = comments && list.length > 0 ? comments.take(list.map((c) => c.id)) : [];
    const back = sent(text);
    const done = (ok: boolean) => {
      if (!ok && taken.length > 0) comments?.restore(taken);
      back(ok);
    };
    setSending(true);
    keepUnsent.current?.('');
    if (to === 'continue') void onContinue({ text: message, ...more, mode, ...modelMore(), ...accountMore() }).then(done);
    else if (turnWait) void onAnswer('answer', turnWait, { ...more, ...modeMore(), ...modelMore(), ...accountMore() }).then(done);
  };
  // Gone, the diffs take no new comments and drafts can't be edited; they stay to be read or deleted, with why.
  const commentsApi: CommentsApi | null = comments && !(gone !== null && drafted === 0)
    ? { drafts: comments.drafts.comments, add: comments.add, edit: comments.edit, remove: comments.remove, sendAll: send, readOnly: gone !== null }
    : null;
  const commentsBlocked = gone !== null ? `The worktree of this run is gone: it was ${gone}. Claude can't get these comments.`
    : working || view.status === 'running' ? 'Claude is working — send when the turn ends.'
    : 'Send when this stage has finished and the run is not working.';

  const choose = (choice: Choice, w: BlockWaitingEvent, deny: string) => {
    const more: AnswerMore = choice === 'deny' ? (deny ? { text: deny } : {}) : modeMore();
    void onAnswer(choice, w, more).then((ok) => ok && choice !== 'deny' && setChosenMode(null));
  };
  /** A question is answered with allow plus `answers` (api.md §10.3, §10.7). */
  const answerQuestions = (answers: Answers, w: BlockWaitingEvent) => {
    void onAnswer('allow', w, { answers, ...modeMore() }).then((ok) => ok && setChosenMode(null));
  };

  // Stop stays pressed until Claude's turn ends.
  useEffect(() => {
    if (!view.interrupted && !working) setStopping(false);
  }, [view.interrupted, working]);
  const stop = () => {
    setStopping(true);
    void onInterrupt().then((ok) => ok || setStopping(false));
  };

  // Follow the newest line, unless the reader scrolled up: the panel is what scrolls.
  const list = useRef<HTMLOListElement>(null);
  const atBottom = useRef(true);
  useEffect(() => {
    const box = list.current?.closest<HTMLElement>('[data-panel]');
    if (!box) return;
    const onScroll = () => {
      atBottom.current = box.scrollTop + box.clientHeight >= box.scrollHeight - NEAR;
    };
    box.addEventListener('scroll', onScroll);
    return () => box.removeEventListener('scroll', onScroll);
  }, []);
  // The panel changes height (the flow band above it is laid out, the window resizes): the newest line stays in view,
  // and so does an open question.
  useEffect(() => {
    const box = list.current?.closest<HTMLElement>('[data-panel]');
    if (!box || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() => {
      if (atBottom.current) box.scrollTop = box.scrollHeight;
      const ask = list.current?.querySelector<HTMLElement>('[data-ask-open]');
      if (ask) bringIn(box, ask);
    });
    watch.observe(box);
    return () => watch.disconnect();
  }, []);
  const { showAsk } = props;
  useEffect(() => {
    if (showAsk === undefined) return;
    const box = list.current?.closest<HTMLElement>('[data-panel]');
    const ask = list.current?.querySelector<HTMLElement>('[data-ask-open]');
    if (box && ask) bringIn(box, ask);
  }, [showAsk]);
  const last = items.at(-1);
  const lastKey = `${items.length}:${last?.key ?? ''}:${last?.kind === 'claude' ? last.text.length : ''}`;
  useLayoutEffect(() => {
    const box = list.current?.closest<HTMLElement>('[data-panel]');
    if (box && atBottom.current) box.scrollTop = box.scrollHeight;
  }, [lastKey, composing]);

  useEffect(() => {
    if (continuingAsked) input.current?.focus();
  }, [continuingAsked]);

  // A child line clicked on the canvas: its card scrolls into view and is marked for 2 seconds, once it is drawn.
  const { showCard } = props;
  const [marked, setMarked] = useState<string | null>(null);
  const shownFor = useRef<number | null>(null);
  const cardKeys = items.flatMap((i) => (i.kind === 'subagent' ? [i.card.key] : [])).join(' ');
  useEffect(() => {
    if (!showCard || shownFor.current === showCard.at) return;
    const keys = cardKeys === '' ? [] : cardKeys.split(' ');
    const key = showCard.subagent !== null && keys.includes(showCard.subagent) ? showCard.subagent : showCard.subagent === null ? keys[0] : undefined;
    if (key === undefined) return;
    shownFor.current = showCard.at;
    atBottom.current = false;
    const el = [...(list.current?.querySelectorAll<HTMLElement>('[data-subagent]') ?? [])].find((x) => x.dataset.subagent === key);
    const box = list.current?.closest<HTMLElement>('[data-panel]');
    // Only the chat's own scroll area moves, never the page: the card to the middle of the panel.
    if (el && box) centreIn(box, el);
    setMarked(key);
  }, [showCard, cardKeys]);
  const markedAt = showCard?.at;
  useEffect(() => {
    if (marked === null) return;
    const timer = setTimeout(() => setMarked(null), MARK_MS);
    return () => clearTimeout(timer);
  }, [marked, markedAt]);

  // A permission prompt takes the focus, so Enter allows; never from someone writing in a text box.
  const askSeq = asking?.seq ?? null;
  // The whole card is brought into view, its last field too, not only the focused choice; only the panel scrolls.
  useEffect(() => {
    if (askSeq === null) return;
    const card = list.current?.querySelector<HTMLElement>('[data-ask-open]');
    const box = list.current?.closest<HTMLElement>('[data-panel]');
    if (!typing()) card?.querySelector<HTMLElement>('[data-choice]:not(:disabled)')?.focus({ preventScroll: true });
    if (card && box) bringIn(box, card);
  }, [askSeq]);

  return (
    <CommentsContext.Provider value={commentsApi}>
    <section className={styles.chat} aria-label="Conversation" data-chat>
      <ol ref={list} className={styles.items}>
        {items.map((item) => (
          <Item key={item.key} item={item} props={props} sentFor={sentFor} onChoose={choose} onAnswers={answerQuestions} marked={marked} />
        ))}
        {working && !asking && !chat.items.some((i) => i.kind === 'claude' && i.draft) && (
          <li className={styles.note}>
            {view.held ? 'On hold.' : view.interrupted || stopping ? 'Stopping Claude…' : 'Claude is working…'}
            {!view.held && !view.interrupted && !stopping && chat.since !== null && <WorkingFor since={chat.since} />}
          </li>
        )}
      </ol>

      <SaveAsSnippet within={list} onClosed={() => input.current?.focus()} />

      {drafted > 0 && !composing && <p className={styles.hint}>{commentCount(drafted)} not sent. {commentsBlocked}</p>}

      {!composing && canContinue && view.status === 'done' && (
        <button type="button" className={styles.continue} onClick={() => setContinuing(true)}>
          {props.startsRound == null ? 'Continue as chat' : `Continue chatting${startsRound(props.startsRound)}`}
        </button>
      )}

      {composing && (
        <form
          className={styles.composer}
          aria-label="Message"
          onSubmit={(ev: FormEvent) => {
            ev.preventDefault();
            send();
          }}
          {...attach.handlers}
        >
          <fieldset className={styles.modes}>
            <legend>Mode</legend>
            {(['manual', 'acceptEdits', 'plan'] as const).map((m) => (
              <label key={m}>
                <input type="radio" name={`mode-${block}`} checked={mode === m} onChange={() => setChosenMode(m)} />
                {MODE_LABEL[m]}
              </label>
            ))}
          </fieldset>
          {/* api.md §24.6: what the next message runs on; only with a message, so not while Claude works or a tool waits. */}
          <div className={styles.models} key={sentCount}>
            <label>
              Model:{' '}
              <ModelPicker
                label="Model"
                value={chosenModel ?? asked?.model}
                inherit={asked === null && chosenModel === undefined ? '—' : undefined}
                onChange={setChosenModel}
                disabled={working && !(continuing && !view.chat)}
                title={view.model === null ? undefined : `last turn: ${view.model}`}
                bad={badModel && chosenModel === undefined}
              />
            </label>
            {' · '}
            <label>
              Effort:{' '}
              <EffortPicker
                label="Effort"
                value={chosenEffort !== undefined ? chosenEffort : asked === null ? undefined : asked.effort}
                inherit={asked === null && chosenEffort === undefined ? '—' : undefined}
                none="default"
                onChange={setChosenEffort}
                disabled={working && !(continuing && !view.chat)}
                title={EFFORT_ASKED}
              />
            </label>
            {/* api.md §45.11: the chat's account, next to the model; another one goes with the next message. A chat run's is
                the run header's chip instead. */}
            {accounts && !accountInHeader && (
              <>
                {' · '}
                <label>
                  Account:{' '}
                  <AccountPicker
                    label="Account"
                    accounts={accounts}
                    value={chosenAccount ?? currentAccount}
                    onChange={(id) => setChosenAccount(id)}
                    disabled={working && !(continuing && !view.chat)}
                    title={working && !(continuing && !view.chat) ? 'Claude is working' : undefined}
                  />
                </label>
              </>
            )}
          </div>
          <AttachedList files={attach.files} problem={attach.problem} onRemove={attach.remove} attachInstead={attach.attachInstead} />
          <div className={snippetStyles.anchor}>
            {snippets.picker}
            <textarea
              ref={input}
              value={text}
              rows={3}
              aria-label="Your message"
              placeholder={`${continuing && !view.chat ? 'Continue this stage as a chat' : 'Message Claude'}. ${ATTACH_HINT}`}
              onChange={(ev) => setText(ev.target.value)}
              {...snippets.boxProps}
              onKeyDown={(ev) => {
                if (snippets.keyDown(ev)) return;
                if (ev.key !== 'Enter' || ev.shiftKey || ev.nativeEvent.isComposing) return;
                ev.preventDefault();
                send();
              }}
            />
          </div>
          {switching && <p className={styles.hint}>{SWITCH_NOTE}</p>}
          {accounts && accountMore().account !== undefined && (
            <p className={styles.hint}>{switchNote(accountName(accounts, accountMore().account ?? ''))}</p>
          )}
          <div className={styles.actions}>
            <button type="submit" className={styles.send} disabled={!canSend}>
              Send{props.startsRound != null && !view.chat ? startsRound(props.startsRound) : ''}
            </button>
            <AttachButton onFiles={attach.add} quiet={false} />
            {drafted > 0 && <span className={styles.hint}>+ {commentCount(drafted)}</span>}
            {working && !asking && !(continuing && !view.chat) && (
              <span className={styles.hint}>Claude is working — send when the turn ends, or Stop Claude</span>
            )}
            {working && <button type="button" onClick={stop} disabled={view.interrupted || stopping}>Stop Claude</button>}
            {turnWait?.choices.includes('accept') && (
              (turnWait.verdicts?.length ? turnWait.verdicts : [null]).map((v) => (
                <button
                  key={v ?? 'done'}
                  type="button"
                  data-choice
                  disabled={turnWait.seq === sentFor}
                  onClick={() => void onAnswer('accept', turnWait, v === null ? {} : { verdict: v })}
                >
                  {v === null ? 'Done' : `Done: ${v}`}
                </button>
              ))
            )}
          </div>
        </form>
      )}
    </section>
    </CommentsContext.Provider>
  );
}

/** Scrolls `box` so `el` sits in its middle; only `box` moves, never the page or the panel's place in it. */
export function centreIn(box: HTMLElement, el: HTMLElement): void {
  const offset = el.getBoundingClientRect().top - box.getBoundingClientRect().top;
  const top = Math.max(0, box.scrollTop + offset - (box.clientHeight - el.offsetHeight) / 2);
  if (typeof box.scrollTo === 'function') box.scrollTo({ top });
  else box.scrollTop = top;
}

/** Scrolls `box` just enough to show all of `el` (its top, when taller than the box); only `box` moves, never the page. */
export function bringIn(box: HTMLElement, el: HTMLElement): void {
  const b = box.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  if (r.top >= b.top && r.bottom <= b.bottom) return;
  const shift = r.bottom - r.top > b.bottom - b.top || r.top < b.top ? r.top - b.top : r.bottom - b.bottom;
  const top = Math.max(0, box.scrollTop + shift);
  if (typeof box.scrollTo === 'function') box.scrollTo({ top });
  else box.scrollTop = top;
}
