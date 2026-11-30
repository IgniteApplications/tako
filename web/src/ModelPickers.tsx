import { useState } from 'react';
import { EFFORTS } from './contract';
import { MODEL_CHOICES, isListed } from './models';

const INHERIT = '#inherit';
const OTHER = '#other';
const NONE = '#none';

/** The model picker (api.md §24.6): an optional inherited value first, the specific models by full id, the aliases
 *  (src/models.ts `MODEL_CHOICES`), and "Other…" with a text field for any other id. `value` undefined: the inherited one. `bad`: Claude Code did not know this name; the text
 *  field opens on it. */
export function ModelPicker({ label, value, inherit, onChange, disabled = false, title, bad = false }: {
  label: string;
  value: string | undefined;
  /** The first option's words, "from agent file (sonnet)"; absent, no such option. */
  inherit?: string;
  onChange: (model: string | undefined) => void;
  disabled?: boolean;
  title?: string;
  bad?: boolean;
}) {
  const [other, setOther] = useState(false);
  /** What is typed in "Other…"; null: the value itself. */
  const [typed, setTyped] = useState<string | null>(null);
  const named = value !== undefined && !isListed(value);
  const open = other || named || bad;
  return (
    <>
      <select
        aria-label={label}
        title={title}
        disabled={disabled}
        value={open ? OTHER : value ?? INHERIT}
        onChange={(ev) => {
          const v = ev.target.value;
          setTyped(null);
          setOther(v === OTHER);
          onChange(v === OTHER || v === INHERIT ? undefined : v);
        }}
      >
        {inherit !== undefined && <option value={INHERIT}>{inherit}</option>}
        {MODEL_CHOICES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
        <option value={OTHER}>Other…</option>
      </select>
      {open && (
        <input
          type="text"
          aria-label={`${label}: other`}
          aria-invalid={bad || undefined}
          placeholder="claude-opus-5-5"
          autoFocus={bad || other}
          disabled={disabled}
          value={typed ?? (named ? value : '')}
          onChange={(ev) => {
            setTyped(ev.target.value);
            const v = ev.target.value.trim();
            onChange(v === '' ? undefined : v);
          }}
        />
      )}
    </>
  );
}

/** The effort picker (api.md §24.6): an optional inherited value first, `none` (null), then low to max. `value`
 *  undefined: the inherited one. */
export function EffortPicker({ label, value, inherit, none, onChange, disabled = false, title }: {
  label: string;
  value: string | null | undefined;
  inherit?: string;
  /** The words for null: "default" in a chat, "none" against an agent file; absent, no such option. */
  none?: string;
  onChange: (effort: string | null | undefined) => void;
  disabled?: boolean;
  title?: string;
}) {
  const known = value === undefined || value === null || (EFFORTS as readonly string[]).includes(value);
  return (
    <select
      aria-label={label}
      title={title}
      disabled={disabled}
      value={value === undefined ? INHERIT : value === null ? NONE : value}
      onChange={(ev) => {
        const v = ev.target.value;
        onChange(v === INHERIT ? undefined : v === NONE ? null : v);
      }}
    >
      {inherit !== undefined && <option value={INHERIT}>{inherit}</option>}
      {none !== undefined && <option value={NONE}>{none}</option>}
      {EFFORTS.map((e) => <option key={e} value={e}>{e}</option>)}
      {!known && <option value={value}>{value}</option>}
    </select>
  );
}
