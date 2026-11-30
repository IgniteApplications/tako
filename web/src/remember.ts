// The last chosen project, per browser. A convenience only: storage may be blocked or empty.
const KEY = 'tako.project';

export function rememberedProject(): string | null {
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function rememberProject(id: string): void {
  try {
    window.localStorage.setItem(KEY, id);
  } catch {
    // Not remembered; the picker still works.
  }
}

// Which other projects' agent groups are unfolded in the builder's sidebar, per browser; every one starts folded.
const OPEN_KEY = 'tako.builder.openAgentGroups';

export function openAgentGroups(): string[] {
  try {
    const list: unknown = JSON.parse(window.localStorage.getItem(OPEN_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function rememberAgentGroups(ids: readonly string[]): void {
  try {
    window.localStorage.setItem(OPEN_KEY, JSON.stringify(ids));
  } catch {
    // Not remembered; folding still works for this page.
  }
}
