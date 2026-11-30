// The recorded git answers of web/fixtures/git/ (api.md §29.11), for tests.
import type { GitStatus } from './contract';
import type { GitRecording } from './fixtureGit';
import { parseGitDraft, parseGitStatus } from './parse';

const raw = import.meta.glob('../fixtures/git/**/*.{json,diff}', { query: '?raw', import: 'default', eager: true });
export const text = (name: string): string => {
  const t = raw[`../fixtures/git/${name}`];
  if (typeof t !== 'string') throw new Error(`fixture git/${name} is missing`);
  return t;
};
export const recordedStatus = (name = 'status.json'): GitStatus => parseGitStatus(JSON.parse(text(name)), name);
export function recording(over: Partial<GitStatus> = {}, more: Partial<GitRecording> = {}): GitRecording {
  return {
    start: () => ({ ...recordedStatus(), ...over }),
    diff: (name) => {
      const t = raw[`../fixtures/git/diff/${name}`];
      return typeof t === 'string' ? t : undefined;
    },
    draft: parseGitDraft(JSON.parse(text('draft.json'))),
    pushRefused: JSON.parse(text('push-refused.json')),
    ...more,
  };
}

