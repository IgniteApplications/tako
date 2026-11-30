import { useState } from 'react';
import { nameProblem, slugName } from './builderRules';
import styles from './App.module.css';

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** New pipeline (api.md §13.2 E26): a name, then the builder opens on the empty template. */
export function NewPipeline({ onCreate }: { onCreate: (name: string, purpose: string) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  /** One line, optional: what New run shows under the name. */
  const [purpose, setPurpose] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Create was pressed: an empty name says so too. */
  const [tried, setTried] = useState(false);
  if (!open) {
    return <button type="button" className={styles.newPipeline} onClick={() => setOpen(true)}>New pipeline</button>;
  }
  const slug = slugName(name);
  const problem = nameProblem(slug, name);
  const create = () => {
    setTried(true);
    if (problem !== null || sending) return;
    const n = slug;
    setSending(true);
    setError(null);
    onCreate(n, purpose.trim()).then(
      () => {
        setSending(false);
        setOpen(false);
        setName('');
        setPurpose('');
        setTried(false);
      },
      (err: unknown) => {
        setSending(false);
        setError(message(err));
      },
    );
  };
  return (
    <form
      className={styles.newPipelineForm}
      onSubmit={(ev) => {
        ev.preventDefault();
        create();
      }}
      onKeyDown={(ev) => {
        if (ev.key === 'Escape') setOpen(false);
      }}
    >
      <label className={styles.projectLabel}>
        <span>Pipeline name</span>
        <input autoFocus value={name} onChange={(ev) => setName(ev.target.value)} aria-describedby="new-pipeline-name" />
      </label>
      {/* The name the file gets, or why there is none yet: Create never fails without a word. */}
      {problem === null ? (
        <p id="new-pipeline-name" className={styles.nameNote}>Saved as {slug}</p>
      ) : (name !== '' || tried) && (
        <p id="new-pipeline-name" role="alert" className={styles.addError}>{problem}</p>
      )}
      <label className={styles.projectLabel}>
        <span>Purpose (optional)</span>
        <input value={purpose} onChange={(ev) => setPurpose(ev.target.value.replace(/[\r\n]+/g, ' '))} />
      </label>
      <span className={styles.addProject}>
        <button type="submit" disabled={sending}>Create</button>
        <button type="button" onClick={() => setOpen(false)}>Cancel</button>
      </span>
      {error && <p role="alert" className={styles.addError}>{error}</p>}
    </form>
  );
}
