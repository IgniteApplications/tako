import { useEffect, useRef, useState } from 'react';
import type { Budget, ClaudeUsage, Estimate, EstimateBody } from './contract';
import { estimateBasis, estimateLine } from './budget';
import styles from './DetailPanel.module.css';

/** How long New run waits after the last change before it asks E38 again (api.md §23.5). */
export const ESTIMATE_DELAY_MS = 300;

/** E38's answer for `body`, asked again a moment after it changes (api.md §23.5). Null while the first answer is out, and
 *  after a refusal (an older server without E38). `ask` absent or `body` null: nothing is asked. `onAnswer` gets each
 *  answer with the body it is for. */
export function useEstimate(
  ask: ((body: EstimateBody) => Promise<Estimate>) | undefined, body: EstimateBody | null,
  onAnswer?: (body: EstimateBody, estimate: Estimate) => void,
): Estimate | null {
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  // Asked by what the body says, not by identity: the panel builds a new body (and `ask`) on every render.
  const key = ask && body ? JSON.stringify(body) : null;
  const latest = useRef({ ask, body, onAnswer });
  useEffect(() => {
    latest.current = { ask, body, onAnswer };
  });

  useEffect(() => {
    if (key === null) return;
    let current = true;
    const timer = setTimeout(() => {
      const { ask: asking, body: asked } = latest.current;
      if (!asking || !asked) return;
      asking(asked).then(
        (e) => {
          if (!current) return;
          setEstimate(e);
          latest.current.onAnswer?.(asked, e);
        },
        () => current && setEstimate(null),
      );
    }, ESTIMATE_DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [key]);
  return estimate;
}

/** New run's one line under Start (api.md §23.5): what a run would roughly use. The tooltip says what each number is
 *  based on. Nothing without an answer: the line is a guide, never a reason not to start. */
/** `nameOf`: an account's name, for a run with stages on several accounts (api.md §45.6). */
export function EstimateLine({ estimate, usage, budget, nameOf }: {
  estimate: Estimate | null; usage: ClaudeUsage | null; budget: Budget | null; nameOf?: (id: string) => string;
}) {
  if (estimate === null) return null;
  return <p className={styles.hint} title={estimateBasis(estimate, nameOf)}>{estimateLine(estimate, usage, budget, nameOf)}</p>;
}
