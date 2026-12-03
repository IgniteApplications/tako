import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MergeCheck } from './contract';
import { Badge } from './Badge';
import { Refused } from './data';
import { DiffText } from './DiffText';
import { CommentBar, CommentsContext, useDrafts, type CommentsApi } from './DiffComments';
import { commentCount, commentPlace, formatComments, stillShown, type LineComment } from './comments';
import { diffLines } from './diff';
import { merging, shortCommit, type Worktree } from './worktree';
import { nextRound, roundWords, startsRound, type EarlierRound } from './ownStatus';
import styles from './DetailPanel.module.css';
import { STOPPED, shownError } from './presence';
import { useAgain } from './useBack';

/** Every callback takes the repository it acts on: `project`, the handle of another project's worktree (api.md §19.12);
 *  null for home. */
export interface ResultPanelProps {
  runId: string;
  /** One per repository, home first (api.md §19.11). */
  worktrees: readonly Worktree[];
  /** A repository's E13 name, for its badge and heading; null: home. */
  repoName: (project: string | null) => string;
  /** E19: that repository's diff; null when there is none yet. */
  loadDiff: (project: string | null) => Promise<string | null>;
  /** E20: asked when the panel opens and each time the window gets the focus again. */
  check: (project: string | null) => Promise<MergeCheck>;
  /** E21, E22: resolve once written; the result then changes by its event. Refused, they throw the server's words. */
  onMerge: (project: string | null) => Promise<void>;
  /** E22; `force` only after the user confirmed losing the worktree's hand edits. */
  onDiscard: (project: string | null, force?: boolean) => Promise<void>;
  /** Opens the run E20 names as working in the main folder; `project`: E20's `run_project`, null when it does not say. */
  onOpenRun: (id: string, project: string | null) => void;
  /** A conflict: starts Just Claude in that repository's main folder with this task (E11) and opens it. Refused, it throws. */
  onAskClaude: (task: string, project: string | null) => Promise<void>;
  /** Changes when another run of the project ends or its result moves: E20 is asked again. */
  recheckWhen: string;
  runHref: (id: string, project: string | null) => string;
  /** Above 0 when the panel opened by itself with nothing focused: its heading takes the focus. */
  focusFirst: number;
  onClose: () => void;
  /** Comments on the whole-run diff (research idea #1); absent: the diff takes none. */
  comments?: ResultComments;
  /** The repository's rounds before this one (api.md §42.7): one muted line each above its files. */
  rounds?: (project: string | null) => readonly EarlierRound[];
  /** After a merge (api.md §42.7): opens the stage whose chat goes on in a new round (E16); null when none can. */
  onContinue?: (project: string | null) => (() => void) | null;
}

/** Each file's comments go to one stage, as a chat (E16): by default the last stage that changed the file. */
export interface ResultComments {
  /** The run, for the drafts kept in the browser; null: kept only while shown. */
  key: string | null;
  /** The stages that can take comments: done, in pipeline order. */
  stages: readonly string[];
  /** The stage a file's comments go to by default; `project` null: home. */
  target: (path: string, project: string | null) => string | null;
  /** Why no stage can be continued now (run stopped, a chat working); null: it can. */
  blocked: string | null;
  /** E16 with the comments; refused, it throws the server's words. */
  onSend: (stage: string, text: string) => Promise<void>;
  /** A repository's handle, the prefix of its paths when the run has several (`shop-web/src/Cart.tsx:3`). */
  handle: (project: string | null) => string;
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** A finished run's results (api.md §11.4): one section per repository, home first (§19.12), each merged, discarded or
 *  cleaned up on its own. A run in one repository has one section, with no heading of its own. */
export function ResultPanel({ runId, worktrees, repoName, focusFirst, onClose, ...act }: ResultPanelProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusFirst > 0) heading.current?.focus();
  }, [focusFirst]);
  const several = worktrees.length > 1;
  return (
    <aside className={styles.panel} data-panel aria-label={`Result of ${runId}`}>
      <header className={styles.head}>
        <h2 ref={heading} tabIndex={-1}>result</h2>
        <button type="button" onClick={onClose} aria-label="Close">×</button>
      </header>
      {worktrees.map((w) => (
        <ResultSection
          key={w.project ?? ''} runId={runId} worktree={w} name={several ? repoName(w.project) : null} {...act}
        />
      ))}
    </aside>
  );
}

type SectionProps = Omit<ResultPanelProps, 'worktrees' | 'repoName' | 'focusFirst' | 'onClose'> & {
  worktree: Worktree;
  /** The repository's name, its section's heading; null in a run with one repository. */
  name: string | null;
};

/** One repository's result: the changed files, its diff, Merge when git says it can, else why not, and Discard. After
 *  either, what happened. */
function ResultSection({
  runId, worktree, name, loadDiff, check, onMerge, onDiscard, onOpenRun, onAskClaude, recheckWhen, runHref, comments, rounds, onContinue,
}: SectionProps) {
  const project = worktree.project;
  const prefix = name !== null && comments ? comments.handle(project) : undefined;
  const [error, setError] = useState<string | null>(null);
  /** E19, read again when a new end is committed. */
  const [diff, setDiff] = useState<{ text: string | null } | null>(null);
  /** E19 or E20 failed while Tako was stopped: both read again once it is back (api.md §37.5). */
  const readBack = useAgain(error === STOPPED);
  useEffect(() => {
    let live = true;
    if (readBack > 0) setError((e) => shownError(e));
    loadDiff(project).then(
      (text) => {
        if (live) setDiff({ text });
      },
      (err: unknown) => {
        if (!live) return;
        setDiff({ text: null });
        setError(message(err));
      },
    );
    return () => {
      live = false;
    };
  }, [loadDiff, project, worktree.end, readBack]);
  const earlier = rounds?.(project) ?? [];
  /** Merged and cleaned up: a send or Continue chatting starts the next round (api.md §42.7), and says so. */
  const starts = worktree.state === 'merged' && worktree.removed ? nextRound(earlier) : null;
  const talk = useResultComments(comments, project, worktree.state, diff, starts);
  /** Merge asked with comments waiting: once, "Merge and drop N comments?". */
  const [dropAsk, setDropAsk] = useState(false);

  const committed = worktree.state === 'committed';
  /** Its end commit changes no file (api.md §15.1 "done · no changes"): nothing to merge, only Clean up. E20 is not asked. */
  const empty = committed && worktree.files.length === 0;
  const [merge, setMerge] = useState<MergeCheck | null>(null);
  /** E20 answers in the order they were asked: a late one never replaces a newer one. */
  const asked = useRef(0);
  /** E21's or E22's refusal, the server's words; kept until a newer E20 answers. */
  const [refusal, setRefusal] = useState<string | null>(null);
  /** The E20 asked right after the refusal: its answer keeps the refusal shown. */
  const refusedAt = useRef(0);
  /** An E20 on its way: the answer shown may be stale (edited in the IDE meanwhile), so Merge waits for the new one. */
  const [checking, setChecking] = useState(false);
  const recheck = useCallback(() => {
    const n = ++asked.current;
    setChecking(true);
    check(project).then(
      (c) => {
        if (n !== asked.current) return;
        setChecking(false);
        setMerge(c);
        // A check asked after the one a refusal brought: the refusal's reason may be gone (fixed in the IDE).
        if (n > refusedAt.current) setRefusal(null);
      },
      (err: unknown) => {
        if (n !== asked.current) return;
        setChecking(false);
        setMerge(null);
        setError(message(err));
      },
    );
  }, [check, project]);
  const toMerge = committed && !empty;
  useEffect(() => {
    if (!toMerge) return;
    window.addEventListener('focus', recheck);
    return () => window.removeEventListener('focus', recheck);
  }, [toMerge, recheck]);
  // On opening, and whenever another run of the project ends: it may have changed the main folder.
  useEffect(() => {
    if (toMerge) recheck();
    // `readBack`: Tako is back after a read failed while it was stopped.
  }, [toMerge, recheck, recheckWhen, readBack]);

  /** E21 or E22 on its way: a second click sends nothing. Cleared on a refusal; on success the event ends the panel's buttons. */
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  /** E22 refused: these files were changed by hand in the worktree. Discard anyway sends `force`. */
  const [handEdited, setHandEdited] = useState<string[] | null>(null);
  // The result moved (merged, discarded, or a failed merge put it back): Merge and Discard may be sent again.
  useEffect(() => {
    sending.current = false;
    setBusy(false);
    setConfirming(false);
    setHandEdited(null);
  }, [worktree.state, worktree.failed?.detail]);
  const send = (act: () => Promise<void>) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setRefusal(null);
    act().catch((err: unknown) => {
      sending.current = false;
      setBusy(false);
      setConfirming(false);
      if (err instanceof Refused && err.dirtyWorktree) {
        setHandEdited(err.dirtyWorktree);
        return;
      }
      setRefusal(message(err));
      recheck();
      refusedAt.current = asked.current;
    });
  };
  const discard = (force?: boolean) => send(() => onDiscard(project, force));
  /** E21; the comments waiting go with a merge that went through (the user agreed to drop them). */
  const mergeNow = () => {
    setDropAsk(false);
    send(() => onMerge(project).then(() => talk.drop()));
  };

  const handEditsGroup = handEdited && (
    <div role="group" aria-label="Discard the hand edits?" className={styles.confirm}>
      <p>The worktree has changes you made by hand in: {handEdited.join(', ')}. Discard them anyway?</p>
      <div className={styles.choices}>
        <button type="button" disabled={busy} onClick={() => discard(true)}>Discard anyway</button>
        <button type="button" disabled={busy} onClick={() => setHandEdited(null)}>Cancel</button>
      </div>
    </div>
  );
  /** Where E20 judges the merge: the home main folder, or that project's (api.md §19.12). */
  const folder = project === null ? 'your main folder' : `the main folder of ${project}`;
  const Sub = name === null ? 'h3' : 'h4';

  const goOn = worktree.state === 'merged' && worktree.removed ? onContinue?.(project) ?? null : null;
  const body = (
    <>
      {earlier.map((r) => <p key={r.round} className={styles.none}>{roundWords(r)}</p>)}
      {worktree.state === 'merged' && worktree.merged && merging(worktree) && (
        <p className={styles.status}>Merging into {worktree.merged.into}…</p>
      )}
      {worktree.state === 'merged' && worktree.merged && worktree.removed && (
        <p className={`${styles.status} ${styles.asWritten}`}>
          <span aria-hidden="true">✓</span> Merged into {worktree.merged.into} as {shortCommit(worktree.merged.commit)}
        </p>
      )}
      {goOn && <div className={styles.choices}><button type="button" onClick={goOn}>Continue chatting{starts === null ? '' : startsRound(starts)}</button></div>}
      {worktree.state === 'discarded' && (
        <p className={styles.status}>
          <span aria-hidden="true">–</span> Discarded
        </p>
      )}
      {worktree.failed && !worktree.removed && (
        <p role="alert" className={styles.error}>
          {worktree.failed.step === 'merge'
            ? 'The merge failed; nothing was merged'
            : worktree.merged
              ? `Merged into ${worktree.merged.into} as ${shortCommit(worktree.merged.commit)}, but removing the worktree failed`
              : 'Removing the worktree failed'}
          : {worktree.failed.detail}
        </p>
      )}
      {worktree.handEdits && <p className={styles.none}>Your hand edits were added to the result</p>}
      {shownError(error) && <p role="alert" className={styles.error}>{error}</p>}
      {shownError(refusal) && <p role="alert" className={styles.error}>{refusal}</p>}

      {empty && (
        <div className={styles.result}>
          <p className={styles.status}>No changes.</p>
          {handEdited ? handEditsGroup : (
            // Nothing to lose, so nothing to confirm: E22 removes the worktree and the branch.
            <button type="button" className={styles.discard} disabled={busy} onClick={() => discard()}>Clean up</button>
          )}
        </div>
      )}
      {toMerge && (
        <div className={styles.result}>
          {merge === null ? (
            !error && <p className={styles.none}>checking whether it merges…</p>
          ) : merge.can && merge.into !== null ? (
            dropAsk ? (
              <div role="group" aria-label="Merge and drop the comments?" className={styles.confirm}>
                <p>Merge and drop {commentCount(talk.pending)}?</p>
                <div className={styles.choices}>
                  <button type="button" disabled={busy || checking} onClick={mergeNow}>Merge and drop</button>
                  <button type="button" disabled={busy} onClick={() => setDropAsk(false)}>Cancel</button>
                </div>
              </div>
            ) : (
              <div className={styles.choices}>
                {/* Comments waiting: sending them is the main action, Merge comes second. */}
                {talk.buttons.map((b) => (
                  <button key={b.label} type="button" disabled={talk.blocked !== null || b.busy} onClick={b.onSend}>{b.label}</button>
                ))}
                <button type="button" disabled={busy || checking} onClick={() => (talk.pending > 0 ? setDropAsk(true) : mergeNow())}>
                  {name === null ? `Merge into ${merge.into}` : `Merge ${name} into ${merge.into}`}
                </button>
              </div>
            )
          ) : (
            <Reasons
              check={merge} branch={worktree.branch} folder={folder} onOpenRun={onOpenRun} runHref={runHref} onCheckAgain={recheck}
              onAskClaude={(task) => onAskClaude(task, project)}
            />
          )}
          {/* Merge not offered: the comments' Send stands on its own above the reasons' buttons. */}
          {merge !== null && !(merge.can && merge.into !== null) && talk.buttons.length > 0 && (
            <div className={styles.choices}>
              {talk.buttons.map((b) => (
                <button key={b.label} type="button" disabled={talk.blocked !== null || b.busy} onClick={b.onSend}>{b.label}</button>
              ))}
            </div>
          )}
          {talk.buttons.length > 0 && talk.blocked && <p className={styles.none}>{talk.blocked}</p>}
          {talk.error && <p role="alert" className={styles.error}>{talk.error}</p>}
          {handEdited ? handEditsGroup : merge?.applied ? (
            // The change is in the branch already (merged by hand): nothing is lost, so nothing to confirm. Same E22.
            <button type="button" className={styles.discard} disabled={busy} onClick={() => discard()}>Clean up</button>
          ) : confirming ? (
            <div role="group" aria-label={name === null ? 'Discard the result?' : `Discard ${name}'s result?`} className={styles.confirm}>
              <p>
                {name === null
                  ? `Discard this result? The worktree and the branch ${worktree.branch} are deleted.`
                  : `Discard ${name}'s result? Its worktree and branch ${worktree.branch} in ${name} are deleted.`}
              </p>
              <div className={styles.choices}>
                <button type="button" disabled={busy} onClick={() => discard()}>Discard</button>
                <button type="button" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
              </div>
            </div>
          ) : (
            <button type="button" className={styles.discard} disabled={busy} onClick={() => setConfirming(true)}>
              {name === null ? 'Discard' : `Discard ${name}'s result`}
            </button>
          )}
        </div>
      )}

      <Sub>Changed files</Sub>
      {worktree.files.length === 0 ? (
        <p className={styles.none}>none</p>
      ) : (
        <ul className={styles.files}>
          {worktree.files.map((f) => <li key={f}>{f}</li>)}
        </ul>
      )}
      <Sub>Diff</Sub>
      {talk.outdated}
      <section aria-label={name === null ? `Diff of ${runId}` : `Diff of ${runId} in ${name}`}>
        <CommentsContext.Provider value={talk.api}>
          {diff === null ? <p className={styles.none}>loading…</p> : diff.text === null ? <p className={styles.none}>no diff</p>
            : <DiffText text={diff.text} id={`result/${project ?? ''}`} repo={prefix} />}
        </CommentsContext.Provider>
      </section>
      {!toMerge && talk.bar}
    </>
  );
  if (name === null) return body;
  return (
    <section className={styles.repo} aria-label={`Result in ${name}`}>
      <h3 className={styles.repoHead}>
        <Badge name={name} /> {name} <span className={styles.repoBranch}>· {worktree.branch}</span>
      </h3>
      {body}
    </section>
  );
}

/** One repository's comments on its diff: drafts in the browser, "to <stage>" per file, and one Send per stage (E16
 *  continues one stage at a time, so each goes on its own). A merged or discarded worktree takes none (api.md §10.4). */
function useResultComments(
  comments: ResultComments | undefined, project: string | null, state: Worktree['state'], diff: { text: string | null } | null,
  /** The round a send starts (a merged result), else null. */
  starts: number | null = null,
) {
  const on = comments !== undefined && comments.stages.length > 0;
  const store = useDrafts(on ? `${comments.key ?? ''}/result/${project ?? ''}` : null);
  const [sending, setSending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const lines = useMemo(() => (diff?.text ? diffLines(diff.text) : []), [diff]);
  // Merged, the stage goes on in a new round (api.md §42.7); discarded, nothing can.
  const gone = state === 'discarded';
  // Gone, the diff takes no new comments; drafts from before stay to be read or deleted, with why they can't go.
  // While the diff loads, nothing shows its drafts: nothing is offered to send.
  if (!on || diff === null || (gone && store.drafts.comments.length === 0)) return NO_TALK;
  /** Drafts whose line left the diff (read again at a new end): listed apart, never sent with the others. */
  const shown = (c: LineComment) => stillShown(c, lines);
  const targetOf = (path: string) => {
    const chosen = store.drafts.targets[path];
    return chosen !== undefined && comments.stages.includes(chosen) ? chosen : comments.target(path, project);
  };
  const groups = new Map<string, LineComment[]>();
  for (const c of store.drafts.comments.filter(shown)) {
    const to = targetOf(c.path);
    if (to !== null) groups.set(to, [...(groups.get(to) ?? []), c]);
  }
  const blocked = gone
    ? `This result was ${state}, so no stage can be continued: the comments reach no agent.`
    : comments.blocked;
  /** `old`: one outdated draft, sent anyway on its own, marked (outdated). */
  const send = (stage: string, old?: LineComment) => {
    const list = old ? [old] : store.current().comments.filter((c) => shown(c) && targetOf(c.path) === stage);
    if (sending !== null || blocked !== null || list.length === 0) return;
    setSending(stage);
    setError(null);
    comments.onSend(stage, formatComments(list, old !== undefined)).then(
      () => {
        setSending(null);
        store.removeIds(list.map((c) => c.id));
      },
      (err: unknown) => {
        setSending(null);
        setError(message(err));
      },
    );
  };
  const api: CommentsApi = {
    drafts: store.drafts.comments, add: store.add, edit: store.edit, remove: store.remove,
    // Cmd+Enter sends when the comments go to one stage; to several, each has its own button.
    sendAll: () => {
      const to = new Set(store.current().comments.filter(shown).map((c) => targetOf(c.path)));
      const [one] = [...to];
      if (to.size === 1 && one !== null) send(one);
    },
    targets: { choices: comments.stages, of: targetOf, set: store.setTarget },
    readOnly: gone,
  };
  const buttons = [...groups].map(([stage, list]) => ({ label: `Send ${commentCount(list.length)} to ${stage}${starts === null ? '' : startsRound(starts)}`, onSend: () => send(stage), busy: sending !== null }));
  const said = shownError(error);
  const bar = groups.size === 0 ? null : <CommentBar buttons={buttons} blocked={blocked} error={said} />;
  const old = store.drafts.comments.filter((c) => !shown(c));
  const outdated = old.length === 0 ? null : (
    <section className={styles.outdated} aria-label="Outdated comments">
      <h4>Outdated comments ({old.length})</h4>
      <ul>
        {old.map((c) => {
          const to = targetOf(c.path);
          return (
            <li key={c.id} className={styles.comment}>
              <p><code>{commentPlace(c)}</code> {c.text}</p>
              <span className={styles.commentActions}>
                <button type="button" aria-label={`Delete comment on ${commentPlace(c)}`} onClick={() => store.remove(c.id)}>Delete</button>
                {to !== null && (
                  <button
                    type="button"
                    aria-label={`Send anyway to ${to}: ${commentPlace(c)}`}
                    disabled={blocked !== null || sending !== null}
                    onClick={() => send(to, c)}
                  >
                    Send anyway
                  </button>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      {groups.size === 0 && blocked && <p className={styles.none}>{blocked}</p>}
      {groups.size === 0 && said && <p role="alert" className={styles.error}>{said}</p>}
    </section>
  );
  return { api, bar, outdated, buttons, blocked, error: said, pending: store.drafts.comments.length, drop: store.clear };
}

const NO_TALK = {
  api: null, bar: null, outdated: null, buttons: [] as { label: string; onSend: () => void; busy?: boolean }[], blocked: null as string | null,
  error: null as string | null, pending: 0, drop: () => {},
};

/** tako/<id> sits on the "Tako base" commit, a snapshot of the user's uncommitted work: a git merge would commit that
 *  snapshot to his branch. Only a cherry-pick takes the run's change alone (api.md §11, ADR-012). */
const NEVER_MERGE = 'Never use git merge on that branch: it holds a snapshot of my uncommitted work.';

const capital = (text: string) => `${text[0].toUpperCase()}${text.slice(1)}`;

/** Why Merge is not offered, in E20's terms, each reason on its own (api.md §11.4). */
function Reasons({ check, branch, folder, onOpenRun, runHref, onCheckAgain, onAskClaude }: {
  check: MergeCheck; branch: string; folder: string; onOpenRun: (id: string, project: string | null) => void;
  runHref: (id: string, project: string | null) => string; onCheckAgain: () => void;
  onAskClaude: (task: string) => Promise<void>;
}) {
  const into = check.into ?? 'your branch';
  const busyRun = check.run;
  const named = check.busyGit !== null || check.into === null || busyRun !== null || check.dirty.length > 0
    || check.conflicts.length > 0 || check.applied;
  if (!named) {
    return (
      <div className={styles.reasons}>
        <p>Can't merge right now — check again.</p>
        <button type="button" className={styles.discard} onClick={onCheckAgain}>Check again</button>
      </div>
    );
  }
  return (
    <div className={styles.reasons}>
      {check.busyGit !== null && <p>{capital(folder)} is in the middle of a git {check.busyGit}. Finish or abort it, then merge.</p>}
      {/* Mid-rebase, HEAD is detached: the rebase is the reason, not the branch. */}
      {check.into === null && check.busyGit === null && <p>{capital(folder)} is on no branch (detached HEAD). Check out a branch to merge into.</p>}
      {busyRun !== null && (
        <p>
          Claude is working in {folder} (
          <a
            href={runHref(busyRun, check.runProject)}
            onClick={(ev) => {
              ev.preventDefault();
              onOpenRun(busyRun, check.runProject);
            }}
          >
            {busyRun}
          </a>
          ). Merge when its turn has ended.
        </p>
      )}
      {check.dirty.length > 0 && (
        <>
          <p>These files have uncommitted changes in {folder}, and the run changed them too:</p>
          <ul className={styles.files}>{check.dirty.map((f) => <li key={f}>{f}</li>)}</ul>
          <p>Commit or stash them, then come back here, or ask Claude to:</p>
          <AskClaude
            label="Ask Claude to fix it"
            task={`Commit or set aside my uncommitted changes in ${check.dirty.join(', ')}, then cherry-pick ${branch} onto ${into}. ${NEVER_MERGE} Ask me before committing.`}
            onAsk={onAskClaude}
          />
        </>
      )}
      {check.conflicts.length > 0 && (
        <>
          <p>The run's change conflicts with {into} in:</p>
          <ul className={styles.files}>{check.conflicts.map((f) => <li key={f}>{f}</li>)}</ul>
          <p>Merge it yourself, or ask Claude to:</p>
          <CopyLine text={`git cherry-pick ${branch}`} />
          <AskClaude
            label="Ask Claude to merge it"
            task={`Cherry-pick ${branch} onto ${into} and resolve the conflicts in ${check.conflicts.join(', ')}. ${NEVER_MERGE} Show me the result before committing.`}
            onAsk={onAskClaude}
          />
        </>
      )}
      {check.applied && <p>The change is already in {into}.</p>}
    </div>
  );
}

/** A command to run, and a button that copies it. */
function CopyLine({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard?.writeText(text).then(() => setCopied(true), () => setCopied(false));
  };
  return (
    <div className={styles.copyLine}>
      <code>{text}</code>
      <button type="button" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
    </div>
  );
}

/** Starts Just Claude on what keeps the merge back, once however often it is clicked; refused, the server's words. */
function AskClaude({ label, task, onAsk }: { label: string; task: string; onAsk: (task: string) => Promise<void> }) {
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ask = () => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    onAsk(task).catch((err: unknown) => {
      sending.current = false;
      setBusy(false);
      setError(message(err));
    });
  };
  return (
    <>
      <button type="button" className={styles.discard} disabled={busy} onClick={ask}>{label}</button>
      {shownError(error) && <p role="alert" className={styles.error}>{error}</p>}
    </>
  );
}
