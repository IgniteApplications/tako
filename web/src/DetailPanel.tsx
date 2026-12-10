import { useContext, useEffect, useRef, useState } from 'react';
import type { AnswerMore, Block, BlockFileKind, BlockWaitingEvent, ChatBody, Choice, LiveMessage, TakoEvent } from './contract';
import type { BlockView } from './fold';
import { blockHistory } from './history';
import { CHOICE_LABEL, blockTitle, clockTime, statusIcon, statusWords } from './labels';
import { ChatView, type LoadFile, type OpenLiveText } from './ChatView';
import type { Repo } from './alsoProjects';
import { Badge } from './Badge';
import { DiffTargetContext, DiffText } from './DiffText';
import type { DiffTarget } from './files';
import { CommentBar, CommentsContext, useDrafts, type CommentsApi } from './DiffComments';
import { commentCount, formatComments, type LineComment } from './comments';
import { Markdown } from './Markdown';
import { detailModel, runChoice } from './models';
import { useAccounts } from './AccountPicker';
import { stageAccountWords } from './accounts';
import { RunAgain } from './RunAgain';
import styles from './DetailPanel.module.css';
import { STOPPED, shownError } from './presence';
import { useAgain } from './useBack';

export type { LoadFile } from './ChatView';

/** A stage shown as a conversation: the execution, its live text (E12), and what turn 1 was sent. */
export interface Conversation {
  exec: number;
  open: OpenLiveText;
  /** Counts `block-continued` of that execution: each opens the live text again. */
  reopen: number;
  firstMessage: string | null;
  /** E16 is allowed now. */
  canContinue: boolean;
  /** The project's folder: tool lines show paths relative to it. */
  root: string | null;
  /** The chat's repos, home first, for its "Changes" (api.md §19.7). */
  repos?: readonly Repo[];
  /** The chat's message typed and not sent yet (ChatView). */
  unsent: string;
  onUnsent: (text: string) => void;
  /** The canvas's child lines read the panel's live text (api.md §25.7); a child line clicked opens its card. */
  onMessages?: (messages: readonly LiveMessage[]) => void;
  showCard?: { subagent: string | null; at: number } | null;
  /** A conducted run's gates (api.md §34.6): a question that begins `G: ` offers only Approve and Reject. */
  gates?: readonly string[];
  /** Bring the open question into view; changes on each ask. */
  showAsk?: number;
  /** The run's worktree for this stage was merged or discarded: E16 is refused (api.md §10.4). */
  gone?: 'merged' | 'discarded' | null;
  /** Opened by Continue chatting after a merge (api.md §42.8): the message box is open at once. */
  compose?: boolean;
  /** The stage's tree was merged: continuing starts this round (api.md §42.7); null otherwise. */
  startsRound?: number | null;
}

export interface DetailPanelProps {
  block: Block;
  view: BlockView;
  events: readonly TakoEvent[];
  /** run.tako as text (E2 `source`). */
  source: string;
  /** The file the run was parsed from; `source` is its text. */
  runFile: string;
  /** The file this block's `line` refers to (differs inside a `use`). */
  lineFile: string;
  /** The loops around the block, outermost first: their rounds group its history. */
  loops: readonly string[];
  /** The execution whose output and diff are shown: the latest finished one. */
  exec: number | null;
  /** A gate: the diffs and outputs its inputs name, with the execution to show. `repo`: the E13 name of the other project
   *  a diff was made in (api.md §19.12), null or absent for home. */
  inputs: { block: string; exec: number; kind: BlockFileKind; repo?: string | null; handle?: string }[];
  loadFile: LoadFile;
  /** An imported stage's prompt (api.md §8.1), shown as its input. */
  prompt: string | null;
  /** An imported run has no diffs: E10 is not asked (api.md §8.1). */
  imported: boolean;
  /** A stage Tako ran: shown as a conversation, its turns once, its output the last answer. Null otherwise. */
  conversation: Conversation | null;
  /** E18 for this run. */
  attachmentUrl: (name: string) => string | null;
  /** `side`: next to the canvas, with Expand. `focus`: the main area, with Back to pipeline. */
  layout: 'side' | 'focus';
  /** The seq of the wait whose answer is on its way. */
  sentFor: number | null;
  /** The server refused the last answer to this block. */
  actionError: string | null;
  /** Above 0 when the card was opened from the keyboard, or by itself with nothing focused: the panel then takes the focus. */
  focusFirst: number;
  onClose: () => void;
  onExpand: () => void;
  onBack: () => void;
  /** Resolves true once the server wrote the answer. */
  onAnswer: (choice: Choice, wait: BlockWaitingEvent, more?: AnswerMore) => Promise<boolean>;
  onContinue: (body: ChatBody) => Promise<boolean>;
  onInterrupt: () => Promise<boolean>;
  /** Anything typed or chosen in the panel: a preview tab becomes kept (api.md §18.6). */
  onType?: () => void;
  /** The run, for the diff comments kept in the browser (per run and block); null: kept only while shown. */
  commentsKey?: string | null;
  /** A gate outside a loop that tests it: Reject stops the run (runner.md R1). */
  rejectStops?: boolean;
  /** The diff of this block a Files "changed by" line opened (api.md §49.8): shown open, scrolled to the file. */
  diffTarget?: DiffTarget | null;
  /** E54 from this stage (api.md §30): offered on a stage of a finished or stopped run; null otherwise. */
  onRunAgain?: ((text: string, force: boolean) => Promise<void>) | null;
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** One output or diff, loaded when shown. Shows nothing while loading or when there is none. `repo`: another project's
 *  E13 name, after the title with its badge ("Diff of ui · SW shop-web"). */
function ResultFile({ title, repo = null, handle, block, exec, kind, load }: {
  title: string; repo?: string | null; handle?: string; block: string; exec: number; kind: BlockFileKind; load: LoadFile;
}) {
  // A diff shown at a waiting gate takes comments (they become Reject's message); elsewhere it shows its numbers only.
  const key = `${block}/${exec}/${kind}`;
  const target = useContext(DiffTargetContext);
  const scrollTo = kind === 'diff' && target !== null && target.block === block && target.exec === exec ? target : null;
  const [file, setFile] = useState<{ key: string; text: string | null; error: string | null } | null>(null);
  /** Read again once Tako is back, when it failed only because Tako was stopped (api.md §37.5). */
  const fileBack = useAgain(file?.error === STOPPED);
  useEffect(() => {
    let live = true;
    load(block, exec, kind).then(
      (text) => live && setFile({ key, text, error: null }),
      (err: unknown) => live && setFile({ key, text: null, error: message(err) }),
    );
    return () => {
      live = false;
    };
  }, [load, block, exec, kind, key, fileBack]);

  if (!file || file.key !== key || (file.text === null && shownError(file.error) === null)) return null;
  return (
    <section aria-label={repo === null ? title : `${title} · ${repo}`}>
      <h3>{title}{repo !== null && <> · <Badge name={repo} /> {repo}</>}</h3>
      {file.error !== null ? (
        <p role="alert" className={styles.error}>{file.error}</p>
      ) : kind === 'diff' ? (
        <DiffText text={file.text ?? ''} id={`${block}/${exec}/${repo ?? ''}`} repo={handle} scrollTo={scrollTo} />
      ) : file.text?.trim() ? (
        <Markdown text={file.text} />
      ) : (
        <p className={styles.none}>no output</p>
      )}
    </section>
  );
}

/** An earlier execution's output and diff (E9, E10), read once opened: a rerun or a new round keeps them (api.md §30). */
function EarlierResult({ block, exec, imported, load }: { block: string; exec: number; imported: boolean; load: LoadFile }) {
  const target = useContext(DiffTargetContext);
  // Opened by itself when a Files "changed by" line names this execution.
  const [open, setOpen] = useState(target !== null && target.block === block && target.exec === exec);
  return (
    <details className={styles.more} open={open} onToggle={(ev) => setOpen(ev.currentTarget.open)}>
      <summary>Output and diff of {block}.{exec}</summary>
      {open && (
        <>
          <ResultFile title="Output" block={block} exec={exec} kind="output" load={load} />
          {!imported && <ResultFile title="Diff" block={block} exec={exec} kind="diff" load={load} />}
        </>
      )}
    </details>
  );
}

function SourceAndHistory({ block, events, loops, source, runFile, lineFile, exec, imported, loadFile, conversation }: Pick<
  DetailPanelProps, 'block' | 'events' | 'loops' | 'source' | 'runFile' | 'lineFile' | 'exec' | 'imported' | 'loadFile' | 'conversation'
>) {
  /** The execution the panel shows already: the conversation's, else the latest finished one. */
  const shown = conversation?.exec ?? exec;
  const sourceLine = lineFile === runFile ? source.split('\n')[block.line - 1] ?? null : null;
  const history = blockHistory(block, events, loops);
  const results = block.kind === 'stage' || block.kind === 'run';
  return (
    <>
      <section>
        <h3>Source</h3>
        <p className={styles.where}>{lineFile.split('/').pop()} line {block.line}</p>
        {sourceLine !== null && <pre className={styles.source}>{sourceLine.trim()}</pre>}
      </section>
      {history.length > 0 && (
        <section>
          <h3>History</h3>
          {history.map((g, i) => (
            <div key={i} className={styles.group}>
              {g.label && <h4>{g.label}</h4>}
              <ol className={styles.events}>
                {g.lines.map((l) => (
                  <li key={l.seq}>
                    <span className={styles.time}>{clockTime(l.time)}</span> {l.text}
                  </li>
                ))}
              </ol>
              {results && g.exec !== null && g.exec !== shown && <EarlierResult block={block.id} exec={g.exec} imported={imported} load={loadFile} />}
            </div>
          ))}
        </section>
      )}
    </>
  );
}

export function DetailPanel(props: DetailPanelProps) {
  const {
    block, view, events, exec, inputs, loadFile, prompt, imported, conversation, attachmentUrl, layout,
    sentFor, actionError, focusFirst, onClose, onExpand, onBack, onAnswer, onContinue, onInterrupt, onType,
    commentsKey = null, rejectStops = false, onRunAgain = null, diffTarget = null,
  } = props;
  const [text, setText] = useState('');
  const panel = useRef<HTMLElement>(null);
  const wait = view.wait;
  /** Two or more accounts: the stage's account under its model (api.md §45.11). */
  const accounts = useAccounts();
  // The focus lands on what there is to do: a permission prompt's first choice, the message box, else Close.
  useEffect(() => {
    const p = panel.current;
    if (focusFirst === 0 || !p) return;
    // Never from a field the user is typing in: a prompt arriving mid-sentence would take the next Space or Enter as Allow.
    const typing = document.activeElement;
    if (typing instanceof HTMLTextAreaElement || (typing instanceof HTMLInputElement && typing.type === 'text')) return;
    const target =
      (wait?.reason === 'tool' ? p.querySelector<HTMLElement>('[data-choice]:not(:disabled)') : null) ??
      p.querySelector<HTMLElement>('textarea') ??
      p.querySelector<HTMLElement>('[data-choice]:not(:disabled)') ??
      p.querySelector<HTMLElement>('[data-close]');
    target?.focus();
  }, [focusFirst, wait?.reason]);

  // A chat's waits (turn, tool) are answered in the conversation; every other wait here.
  const ownWait = wait && wait.reason !== 'turn' && wait.reason !== 'tool' ? wait : null;
  const sent = ownWait !== null && ownWait.seq === sentFor;
  const send = () => {
    if (ownWait && text.trim() && !sent) void onAnswer('answer', ownWait, { text: text.trim() });
  };
  const hasResults = block.kind === 'stage' || block.kind === 'run';
  const focus = layout === 'focus';

  // Comments on diff lines (research idea #1), kept per run and block. A chat sends them itself; at a waiting gate they
  // fill Reject's message, and the user still presses Reject.
  const comments = useDrafts(commentsKey === null ? null : `${commentsKey}/${block.id}`);
  const gateWait = ownWait?.reason === 'gate' && ownWait.choices.includes('reject') ? ownWait : null;
  const [rejectText, setRejectText] = useState<string | null>(null);
  const rejectBox = useRef<HTMLTextAreaElement>(null);
  const [filled, setFilled] = useState(0);
  useEffect(() => {
    if (filled > 0) rejectBox.current?.focus();
  }, [filled]);
  /** The drafts on the diffs shown now: a draft on an earlier round's diff has no line to show under, so it never goes. */
  const shownDiffs = new Set(inputs.filter((i) => i.kind === 'diff').map((i) => `${i.block}/${i.exec}/${i.repo ?? ''}`));
  const onShown = (list: readonly LineComment[]) => list.filter((c) => shownDiffs.has(c.where));
  /** The drafts the Reject message holds: only these are cleared once Reject is written. */
  const filledIds = useRef<string[]>([]);
  /** Appends the comments not in the message yet; what the user wrote or changed there stays as it is. */
  const fillReject = () => {
    const fresh = onShown(comments.current().comments).filter((c) => !filledIds.current.includes(c.id));
    if (fresh.length === 0) return;
    const added = formatComments(fresh);
    setRejectText((t) => (t === null || t.trim() === '' ? added : `${t.replace(/\s+$/, '')}\n\n${added}`));
    filledIds.current = [...filledIds.current, ...fresh.map((c) => c.id)];
    setFilled((n) => n + 1);
  };
  const gateComments: CommentsApi | null = gateWait && !sent
    ? { drafts: comments.drafts.comments, add: comments.add, edit: comments.edit, remove: comments.remove, sendAll: fillReject }
    : null;
  /** Approve or Reject with comments waiting asks once first, as Merge does. */
  const [confirm, setConfirm] = useState<'approve' | 'reject' | null>(null);
  /** Answers the wait; written, every comment on the diffs shown is gone from the browser: sent in the message, or
   *  dropped as the user chose. None is left behind hidden. */
  const answerGate = (c: Choice, w: BlockWaitingEvent, text: string) => {
    const ids = onShown(comments.current().comments).map((x) => x.id);
    setConfirm(null);
    void onAnswer(c, w, text ? { text } : {}).then((ok) => {
      if (!ok) return;
      comments.removeIds(ids);
      filledIds.current = [];
      setRejectText(null);
    });
  };
  const choose = (c: Choice, w: BlockWaitingEvent) => {
    const all = gateWait ? onShown(comments.current().comments) : [];
    const fresh = all.filter((x) => !filledIds.current.includes(x.id));
    if (c === 'reject' && fresh.length > 0) return setConfirm('reject');
    if (c === 'approve' && all.length > 0) return setConfirm('approve');
    answerGate(c, w, c === 'reject' ? rejectText?.trim() ?? '' : '');
  };
  /** "Add and reject": the comments not in the message yet go after what it holds. */
  const addAndReject = (w: BlockWaitingEvent) => {
    const fresh = onShown(comments.current().comments).filter((x) => !filledIds.current.includes(x.id));
    answerGate('reject', w, [rejectText?.trim() ?? '', formatComments(fresh)].filter((t) => t !== '').join('\n\n'));
  };
  /** Comments not in the Reject message yet; all on the diffs shown. */
  const drafted = onShown(comments.drafts.comments).filter((c) => !filledIds.current.includes(c.id)).length;
  const shownCount = onShown(comments.drafts.comments).length;
  const stopsWarning = rejectStops ? 'Reject stops the run, so no agent gets these comments.' : null;

  return (
    <DiffTargetContext.Provider value={diffTarget}>
      <aside
        ref={panel}
        className={`${styles.panel} ${focus ? styles.focus : ''}`}
        data-panel
        aria-label={`Details of ${block.id}`}
        onChange={onType}
      >
        <div className={styles.column}>
          <header className={styles.head}>
            <h2>{blockTitle(block)}</h2>
            {focus ? (
              <button type="button" className={styles.headButton} data-close onClick={onBack}>Back to pipeline</button>
            ) : (
              <span className={styles.headButtons}>
                <button type="button" className={styles.headButton} onClick={onExpand}>Expand</button>
                <button type="button" data-close onClick={onClose} aria-label="Close">×</button>
              </span>
            )}
          </header>
          <p className={styles.status}>
            <span aria-hidden="true">{statusIcon(view)}</span> {statusWords(view)}
          </p>
          {view.asked !== null && <p className={styles.where} data-model>{detailModel(view.asked, view.model, runChoice(events, block.id))}</p>}
          {accounts && block.kind === 'stage' && stageAccountWords([...accounts], events, block.id) !== null && (
            <p className={styles.where} data-account>{stageAccountWords([...accounts], events, block.id)}</p>
          )}

          {ownWait?.text && <p className={styles.waitText}>{ownWait.text}</p>}
          {ownWait?.choices.includes('answer') && (
            <form
              className={styles.answer}
              onSubmit={(ev) => {
                ev.preventDefault();
                send();
              }}
            >
              <textarea
                value={text}
                onChange={(ev) => setText(ev.target.value)}
                onKeyDown={(ev) => {
                  if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) {
                    ev.preventDefault();
                    send();
                  }
                }}
                rows={3}
                aria-label="Your answer"
              />
              <button type="submit" disabled={!text.trim() || sent}>Answer</button>
            </form>
          )}
          {gateWait && rejectText !== null && (
            <div className={styles.answer}>
              <span aria-hidden="true">Reject message</span>
              <textarea ref={rejectBox} aria-label="Reject message" value={rejectText} rows={6} onChange={(ev) => setRejectText(ev.target.value)} />
              {stopsWarning && <p className={styles.warn}>{stopsWarning}</p>}
            </div>
          )}
          {ownWait && confirm !== null && (
            <div
              role="group"
              aria-label={confirm === 'reject' ? 'Reject without the comments?' : 'Approve and drop the comments?'}
              className={styles.confirm}
            >
              <p>{confirm === 'reject' ? `Reject without ${commentCount(drafted)}?` : `Approve and drop ${commentCount(shownCount)}?`}</p>
              <div className={styles.choices}>
                {confirm === 'reject' ? (
                  <>
                    <button type="button" data-choice disabled={sent} onClick={() => addAndReject(ownWait)}>Add and reject</button>
                    <button type="button" data-choice disabled={sent} onClick={() => answerGate('reject', ownWait, rejectText?.trim() ?? '')}>Reject without them</button>
                  </>
                ) : (
                  <button type="button" data-choice disabled={sent} onClick={() => answerGate('approve', ownWait, '')}>Approve and drop</button>
                )}
                <button type="button" onClick={() => setConfirm(null)}>Cancel</button>
              </div>
            </div>
          )}
          {ownWait && confirm === null && ownWait.choices.some((c) => c !== 'answer') && (
            <div className={styles.choices}>
              {ownWait.choices.filter((c) => c !== 'answer').map((c) => (
                <button key={c} type="button" data-choice disabled={sent} onClick={() => choose(c, ownWait)}>{CHOICE_LABEL[c]}</button>
              ))}
            </div>
          )}
          {shownError(actionError) && <p role="alert" className={styles.error}>{actionError}</p>}
          {onRunAgain && <RunAgain key={block.id} stage={block.name ?? block.id} version={events.length} onRun={onRunAgain} />}

          {conversation ? (
            <>
              {/* Open by itself once the block was run again (api.md §30), or a Files line names an earlier execution. */}
              <details
                className={styles.more}
                open={events.some((e) => e.type === 'run-rewound' && e.blocks.includes(block.id)) || (diffTarget !== null && diffTarget.exec !== conversation.exec)}
              >
                <summary>Source and history</summary>
                <SourceAndHistory {...props} />
              </details>
              <ChatView
                key={conversation.exec}
                block={block.id}
                exec={conversation.exec}
                events={events}
                view={view}
                firstMessage={conversation.firstMessage}
                open={conversation.open}
                reopen={conversation.reopen}
                loadFile={loadFile}
                attachmentUrl={attachmentUrl}
                sentFor={sentFor}
                canContinue={conversation.canContinue}
                root={conversation.root}
                repos={conversation.repos}
                unsent={conversation.unsent}
                onUnsent={conversation.onUnsent}
                onMessages={conversation.onMessages}
                showCard={conversation.showCard}
                gates={conversation.gates}
                showAsk={conversation.showAsk}
                comments={imported ? null : comments}
                gone={conversation.gone ?? null}
                compose={conversation.compose}
                startsRound={conversation.startsRound ?? null}
                onAnswer={onAnswer}
                onContinue={onContinue}
                onInterrupt={onInterrupt}
              />
            </>
          ) : (
            <CommentsContext.Provider value={gateComments}>
              {inputs.map((i) => (
                <ResultFile
                  key={`${i.block}/${i.kind}`}
                  title={`${i.kind === 'diff' ? 'Diff' : 'Output'} of ${i.block}`}
                  repo={i.repo ?? null}
                  handle={i.handle}
                  block={i.block}
                  exec={i.exec}
                  kind={i.kind}
                  load={loadFile}
                />
              ))}
              {gateComments && drafted > 0 && (
                <CommentBar
                  buttons={[{ label: `Add ${commentCount(drafted)} to Reject`, onSend: fillReject }]}
                  blocked={null}
                  warning={rejectText === null ? stopsWarning : null}
                />
              )}
              {hasResults && exec !== null && (
                <>
                  <ResultFile title="Output" block={block.id} exec={exec} kind="output" load={loadFile} />
                  {imported ? (
                    <section aria-label="Diff">
                      <h3>Diff</h3>
                      <p className={styles.none}>No diff (imported)</p>
                    </section>
                  ) : (
                    <ResultFile title="Diff" block={block.id} exec={exec} kind="diff" load={loadFile} />
                  )}
                </>
              )}
              {prompt !== null && (
                <section aria-label="Prompt">
                  <h3>Prompt</h3>
                  <pre className={styles.output}>{prompt}</pre>
                </section>
              )}
              <SourceAndHistory {...props} />
            </CommentsContext.Provider>
          )}
        </div>
      </aside>
    </DiffTargetContext.Provider>
  );
}
