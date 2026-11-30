import { useState } from 'react';
import type { Answers, BlockWaitingEvent, Question } from './contract';
import type { Ask } from './chat';
import { NOTHING, answersOf, toggle, typeOther, type Pick } from './questions';
import styles from './Chat.module.css';

const valueText = (a: string | string[]) => (Array.isArray(a) ? a.join(', ') : a);

/** Claude's questions (api.md §10.7): per question its header, the question, its options with their descriptions
 *  (radio, or checkboxes when several may be picked) and "Other". One Send for all; Deny with an optional message.
 *  Never "Always": a question is answered each time. Marked by a double border, a "?" and the words "Claude asks you". */
export function QuestionCard({ ask, questions, sent, onSend, onDeny, gate = false }: {
  ask: Ask; questions: readonly Question[]; sent: boolean;
  /** A conducted run's gate question (api.md §34.6): only Approve and Reject, each sent at once. */
  gate?: boolean;
  onSend: (answers: Answers, wait: BlockWaitingEvent) => void;
  onDeny: (text: string, wait: BlockWaitingEvent) => void;
}) {
  const { wait, answer } = ask;
  const [picks, setPicks] = useState<Pick[]>(() => questions.map(() => NOTHING));
  const [deny, setDeny] = useState('');
  const header = (q: Question) => q.header || q.question;

  if (answer) {
    const given = answer.answers ?? {};
    return (
      <div className={styles.questionDone} aria-label="Claude asked you">
        <span>Claude asked you — </span>
        {answer.choice === 'deny' ? (
          <span>you denied it{answer.text ? `: ${answer.text}` : ''}</span>
        ) : (
          <ul aria-label="Your answers">
            {questions.map((q) => (
              <li key={q.question}>{header(q)}: {q.question in given ? valueText(given[q.question]) : 'not answered'}</li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  if (gate) {
    const q = questions[0];
    return (
      <div className={styles.question} role="group" aria-label="Claude asks you" data-ask-open>
        <p className={styles.questionTitle}><span aria-hidden="true">?</span> Claude asks you</p>
        <p>
          {q.header && <><span className={styles.questionHeader}>{q.header}</span>{' '}</>}
          <span>{q.question}</span>
        </p>
        <div className={styles.askChoices}>
          {(['Approve', 'Reject'] as const).map((label, k) => (
            <button
              key={label}
              type="button"
              disabled={sent}
              onClick={() => onSend({ [q.question]: label }, wait)}
              // Approve takes the focus when the card opens (ChatView), as Allow does on a tool request.
              {...(k === 0 ? { 'data-choice': true } : {})}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    );
  }

  /** Send waits until every question has an answer: an option, or Other with text. */
  const answers = answersOf(questions, picks);
  const set = (i: number, next: Pick) => setPicks((have) => have.map((p, j) => (j === i ? next : p)));
  return (
    <div className={styles.question} role="group" aria-label="Claude asks you" data-ask-open>
      <p className={styles.questionTitle}><span aria-hidden="true">?</span> Claude asks you</p>
      {questions.map((q, i) => {
        const pick = picks[i] ?? NOTHING;
        const type = q.multiSelect ? 'checkbox' : 'radio';
        const name = `question-${wait.seq}-${i}`;
        return (
          <fieldset key={q.question} className={styles.questionSet}>
            <legend>
              {q.header && <><span className={styles.questionHeader}>{q.header}</span>{' '}</>}
              <span>{q.question}</span>
              {q.multiSelect && <>{' '}<span className={styles.muted}>(pick any)</span></>}
            </legend>
            {q.options.map((o, k) => (
              <label key={o.label} className={styles.option}>
                <input
                  type={type}
                  name={name}
                  checked={pick.chosen.includes(o.label)}
                  onChange={() => set(i, toggle(q, pick, o.label))}
                  // The first option takes the focus when the card opens (ChatView), as Allow does on a tool request.
                  {...(i === 0 && k === 0 ? { 'data-choice': true } : {})}
                />
                <span>
                  <span className={styles.optionLabel}>{o.label}</span>
                  {o.description && <span className={styles.optionText}>{o.description}</span>}
                </span>
              </label>
            ))}
            <label className={styles.option}>
              <input type={type} name={name} checked={pick.other !== null} onChange={() => set(i, toggle(q, pick, null))} />
              <span className={styles.optionLabel}>Other</span>
            </label>
            <input
              type="text"
              className={styles.otherText}
              value={pick.other ?? ''}
              aria-label={`Other answer to: ${q.question}`}
              placeholder="Other: type your answer"
              onChange={(ev) => set(i, typeOther(q, pick, ev.target.value))}
            />
          </fieldset>
        );
      })}
      <div className={styles.askChoices}>
        <button type="button" disabled={sent || Object.keys(answers).length < questions.length} onClick={() => onSend(answers, wait)}>Send</button>
        <button type="button" disabled={sent} onClick={() => onDeny(deny.trim(), wait)}>Deny</button>
      </div>
      <input
        type="text"
        value={deny}
        onChange={(ev) => setDeny(ev.target.value)}
        aria-label="What Claude should do instead (optional)"
        placeholder="What Claude should do instead (optional)"
      />
    </div>
  );
}
