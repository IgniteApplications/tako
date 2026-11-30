// Claude's questions (api.md §10.7): what was picked per question -> E5 `answers`. Pure; no React.
import type { Answers, Question } from './contract';

/** The tool Claude asks with. */
export const QUESTION_TOOL = 'AskUserQuestion';

/** What is picked for one question: option labels, and the "Other" text (null while Other is not picked). */
export interface Pick { chosen: string[]; other: string | null }

export const NOTHING: Pick = { chosen: [], other: null };

/** One question's value, or null when nothing is picked (a question left out is allowed). The label; with
 *  `multiSelect` the labels in option order, then the Other text, joined by `, `, or as a list when one of them holds
 *  `, `. Other: the typed text as is; blank counts as not answered. */
export function answerOf(q: Question, pick: Pick): string | string[] | null {
  const other = pick.other !== null && pick.other.trim() !== '' ? pick.other : null;
  if (!q.multiSelect) return other ?? pick.chosen[0] ?? null;
  const labels = [...q.options.map((o) => o.label).filter((l) => pick.chosen.includes(l)), ...(other === null ? [] : [other])];
  if (labels.length === 0) return null;
  return labels.some((l) => l.includes(', ')) ? labels : labels.join(', ');
}

/** E5 `answers`: each answered question's text to its value. */
export function answersOf(questions: readonly Question[], picks: readonly Pick[]): Answers {
  const out: Answers = {};
  questions.forEach((q, i) => {
    const a = answerOf(q, picks[i] ?? NOTHING);
    if (a !== null) out[q.question] = a;
  });
  return out;
}

/** A pick after clicking an option: radio replaces, checkbox toggles. Other is picked or unpicked the same way. */
export function toggle(q: Question, pick: Pick, label: string | null): Pick {
  if (!q.multiSelect) return label === null ? { chosen: [], other: pick.other ?? '' } : { chosen: [label], other: null };
  if (label === null) return { ...pick, other: pick.other === null ? '' : null };
  return { ...pick, chosen: pick.chosen.includes(label) ? pick.chosen.filter((l) => l !== label) : [...pick.chosen, label] };
}

/** Typing in Other picks it (and, for one answer only, unpicks the options). */
export function typeOther(q: Question, pick: Pick, text: string): Pick {
  return q.multiSelect ? { ...pick, other: text } : { chosen: [], other: text };
}
