// Reads E74's recorded answers (api.md §43.8) straight from web/fixtures/spend/ for tests.
import type { Spend } from './contract';
import { parseSpend } from './parse';

const files = import.meta.glob('../fixtures/spend/*.json', { query: '?raw', import: 'default', eager: true });

export function rawSpend(name: string): unknown {
  const text = files[`../fixtures/spend/${name}.json`];
  if (typeof text !== 'string') throw new Error(`no fixture spend/${name}.json`);
  return JSON.parse(text);
}

export const spendFixture = (name: string): Spend => parseSpend(rawSpend(name), `spend/${name}.json`);
