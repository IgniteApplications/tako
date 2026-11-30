// jsdom lacks what React Flow measures with (reactflow.dev/learn/advanced-use/testing).
import { afterEach } from 'vitest';
import { cleanup, configure } from '@testing-library/react';

// findBy and waitFor wait up to 5 s, not 1 s: on a busy machine (the Raku suite running alongside)
// connect, E13, E1, E2 and the first draw can take longer than 1 s. A passing test is not slower.
configure({ asyncUtilTimeout: 5000 });

// Node 25's own `localStorage` (without --localstorage-file) shadows jsdom's and has no methods: an in-memory one.
const stored = new Map<string, string>();
const memoryStorage = {
  getItem: (k: string) => stored.get(k) ?? null,
  setItem: (k: string, v: string) => void stored.set(k, String(v)),
  removeItem: (k: string) => void stored.delete(k),
  clear: () => stored.clear(),
  key: (i: number) => [...stored.keys()][i] ?? null,
  get length() {
    return stored.size;
  },
};
Object.defineProperty(window, 'localStorage', { value: memoryStorage, configurable: true });

afterEach(() => {
  cleanup();
  stored.clear();
});

class ResizeObserverStub {
  constructor(private readonly callback: (entries: { target: Element }[]) => void) {}
  observe(target: Element) {
    this.callback([{ target }]);
  }
  unobserve() {}
  disconnect() {}
}

class DOMMatrixReadOnlyStub {
  m22: number;
  constructor(transform: string) {
    const scale = /scale\(([\d.]+)\)/.exec(transform)?.[1];
    this.m22 = scale !== undefined ? Number(scale) : 1;
  }
}

Object.assign(globalThis, { ResizeObserver: ResizeObserverStub, DOMMatrixReadOnly: DOMMatrixReadOnlyStub });
Object.defineProperties(HTMLElement.prototype, {
  offsetHeight: { get() { return Number.parseFloat(this.style.height) || 1; } },
  offsetWidth: { get() { return Number.parseFloat(this.style.width) || 1; } },
});

// jsdom has no Range.getClientRects: CodeMirror measures text with it (the editor's tests read its state, not its layout).
if (typeof Range.prototype.getClientRects !== 'function') {
  const none = () => Object.assign([] as DOMRect[], { item: () => null }) as unknown as DOMRectList;
  Range.prototype.getClientRects = none;
  Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
}
