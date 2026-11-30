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

// Which stages' flows are open (api.md §34.2), per tab, as `<run>#<block>`: a per-tab choice like open groups.
const FLOWS_KEY = 'tako.openFlows';

export function readOpenFlows(): Set<string> {
  try {
    const list: unknown = JSON.parse(window.sessionStorage.getItem(FLOWS_KEY) ?? '[]');
    return new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

export function keepOpenFlows(keys: ReadonlySet<string>): void {
  try {
    window.sessionStorage.setItem(FLOWS_KEY, JSON.stringify([...keys]));
  } catch {
    // Not kept; the flow still opens and closes on this page.
  }
}

// Which full-width chats have their flow band closed (api.md §34.2), per tab, as `<run>#<block>`: open by default.
const BANDS_KEY = 'tako.closedFlowBands';

export function readClosedBands(): Set<string> {
  try {
    const list: unknown = JSON.parse(window.sessionStorage.getItem(BANDS_KEY) ?? '[]');
    return new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

export function keepClosedBands(keys: ReadonlySet<string>): void {
  try {
    window.sessionStorage.setItem(BANDS_KEY, JSON.stringify([...keys]));
  } catch {
    // Not kept; the band still opens and closes on this page.
  }
}
