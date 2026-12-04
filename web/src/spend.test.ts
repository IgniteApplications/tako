// Spend per project and per agent (api.md §43.6, §43.7): E74 parsed at the edge, the recorded server, and the words.
import { describe, expect, it } from 'vitest';
import type { SpendAgent } from './contract';
import { Refused } from './data';
import { BAD_RANGE, fixtureSpend } from './fixtureSpend';
import { ParseError, parseSpend } from './parse';
import {
  BIAS_WORDS, ESTIMATE_NOTE, OUTSIDE_NOTE, SPLIT_WORDS, agentName, agentWords, gapsLine, headShare, isRough, projectWords, rowShare, sortSpend, spendHead,
} from './spend';

import { rawSpend as raw, spendFixture } from './spendFixtures.test-util';
import { localWhen } from './usage';

const now = new Date('2026-12-04T15:02:00+01:00');
/** "(as of 14:58)" in the zone the suite runs in. */
const asOf = `(as of ${localWhen('2026-12-04T14:58:00+01:00', now)})`;
const agent = (a: Partial<SpendAgent>): SpendAgent => ({ agent: 'x', cost: 1, share: 0.004, uses: 1, stage: 1, subagent: 0, ...a });

describe('E74 at the edge (api.md §43.6)', () => {
  it('reads every recorded answer', () => {
    for (const name of ['week', 'today', '30d', 'all', 'unknown', 'above']) expect(() => spendFixture(name)).not.toThrow();
    const week = spendFixture('week');
    expect(week.factor).toEqual({ perDollarWeek: 0.00402, windows: 9, spread: 2.6 });
    expect(week.window).toEqual({ used: 0.46, seenAt: '2026-12-04T14:58:00+01:00' });
    expect(week.outside).toEqual({ share: 0.327, why: null });
    expect(spendFixture('above').outside).toEqual({ share: null, why: 'above' });
    expect(spendFixture('30d').outside).toBeNull();
  });

  it('refuses a range, an outside or a share it does not know', () => {
    const week = raw('week') as Record<string, unknown>;
    expect(() => parseSpend({ ...week, range: { name: 'year', from: '', to: '' } })).toThrow(ParseError);
    expect(() => parseSpend({ ...week, outside: { share: null } })).toThrow(ParseError);
    expect(() => parseSpend({ ...week, tako: { cost: 1, share: '13%' } })).toThrow(ParseError);
  });

  it('the recorded server answers by range, and a range it does not know is its 400', async () => {
    const spend = fixtureSpend((r) => spendFixture(r));
    expect((await spend('30d')).range.name).toBe('30d');
    const refused = await spend('year').catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(Refused);
    expect((refused as Refused).status).toBe(400);
    expect((refused as Refused).message).toBe(BAD_RANGE);
  });
});

describe('the headline (api.md §43.7)', () => {
  it('this week: Tako, outside Tako with its note, the reading; a bar; dollars, "an estimate", the bias said, rough', () => {
    const head = spendHead(spendFixture('week'), now);
    expect(head.parts.map((p) => p.text)).toEqual(['Tako ≈ 13% of this week', 'outside Tako ≈ 33%', `week at 46% ${asOf}`]);
    expect(head.parts.map((p) => p.note)).toEqual([null, OUTSIDE_NOTE, null]);
    expect(head.bar).toEqual({ tako: 13.3, outside: 32.7, free: 54 });
    expect(head.price).toBe('$33.20 at API list price');
    expect(head.bias).toBe(BIAS_WORDS);
    expect(head.rough?.note).toBe('The windows behind the factor vary 2.6×: use outside Tako, or models that use the window differently');
  });

  it('today in percent of a week; 30 days and all time in weekly windows; no outside part, no bias', () => {
    expect(spendHead(spendFixture('today'), now).parts).toEqual([{ text: 'Tako ≈ 0.8% of a week today', note: null }]);
    expect(spendHead(spendFixture('30d'), now).parts.map((p) => p.text)).toEqual(['Tako ≈ 0.5 weekly windows in the last 30 days']);
    const all = spendHead(spendFixture('all'), now);
    expect(all.parts.map((p) => p.text)).toEqual(['Tako ≈ 1.6 weekly windows in all time']);
    expect(all).toMatchObject({ bar: null, bias: null });
  });

  it('the bias is said in every range while the week shows use outside Tako; the estimate note names both biases and the split', () => {
    expect(spendHead(spendFixture('30d'), now, 0.327).bias).toBe(BIAS_WORDS);
    expect(spendHead(spendFixture('today'), now, 0.327).bias).toBe(BIAS_WORDS);
    expect(spendHead(spendFixture('all'), now, 0).bias).toBeNull();
    expect(spendHead(spendFixture('all'), now, null).bias).toBeNull();
    expect(spendHead({ ...spendFixture('today'), tako: { cost: 0, share: 0 }, projects: [] }, now, 0.327).bias).toBeNull();
    expect(ESTIMATE_NOTE).toMatch(/the same factor for every model/);
    expect(ESTIMATE_NOTE).toMatch(/how a stage's cost splits between its agent and its subagents is partly estimated\./);
    // The bias is always one hover or focus away, also where the line does not say it (outside can't tell, no reading).
    expect(ESTIMATE_NOTE.endsWith(BIAS_WORDS)).toBe(true);
    expect(OUTSIDE_NOTE).toMatch(/and Tako's own calls outside runs\.$/);
  });

  it('share unknown: the dollars are the headline, "window % unknown yet", no estimate words', () => {
    const head = spendHead(spendFixture('unknown'), now);
    expect(head.parts.map((p) => p.text)).toEqual(['Tako $33.20 at API list price', 'window % unknown yet']);
    expect(head).toMatchObject({ bar: null, price: null, bias: null, rough: null, split: SPLIT_WORDS });
    const whole = spendFixture('unknown');
    const only = (keep: (a: { stage: number; subagent: number }) => boolean) => ({ ...whole, projects: whole.projects.map((p) => ({ ...p, agents: p.agents.filter(keep) })) });
    // A row that only worked as a subagent is from a split too; only rows with no subagent dollars need no "≈" line.
    expect(spendHead(only((a) => a.stage === 0), now).split).toBe(SPLIT_WORDS);
    expect(spendHead(only((a) => a.subagent === 0), now).split).toBeNull();
  });

  it('Tako above the reading: no outside number, no bar, no bias', () => {
    const head = spendHead(spendFixture('above'), now);
    expect(head.parts.map((p) => p.text)).toEqual([
      'Tako ≈ 13% of this week', "outside Tako: can't tell, Tako's estimate is above the week's reading", `week at 10% ${asOf}`,
    ]);
    expect(head).toMatchObject({ bar: null, bias: null });
  });

  it('outside Tako at exactly 0 reads "≈ 0%", and says no bias', () => {
    const week = spendFixture('week');
    const head = spendHead({ ...week, outside: { share: 0, why: null } }, now);
    expect(head.parts[1].text).toBe('outside Tako ≈ 0%');
    expect(head.bias).toBeNull();
  });

  it('no reading this week: no outside part', () => {
    const week = spendFixture('week');
    expect(spendHead({ ...week, window: null, outside: null }, now).parts).toEqual([
      { text: 'Tako ≈ 13% of this week', note: null }, { text: 'no reading this week yet', note: null },
    ]);
  });

  it('a reading with no time: the week without "(as of …)"', () => {
    const week = spendFixture('week');
    expect(spendHead({ ...week, window: { used: 0.46, seenAt: null } }, now).parts[2].text).toBe('week at 46%');
  });

  it('nothing from Tako in the range: said so, with no estimate, no "<" and no rough', () => {
    const today = spendFixture('today');
    const empty = { ...today, tako: { cost: 0, share: 0 }, projects: [] };
    expect(spendHead(empty, now)).toEqual({ parts: [{ text: 'Nothing from Tako today', note: null }], bar: null, price: null, bias: null, rough: null, split: null });
    const week = spendFixture('week');
    const quiet = spendHead({ ...week, tako: { cost: 0, share: 0 }, outside: { share: 0.46, why: null }, projects: [] }, now);
    expect(quiet.parts.map((p) => p.text)).toEqual(['Nothing from Tako this week', 'outside Tako ≈ 46%', `week at 46% ${asOf}`]);
    expect(quiet).toMatchObject({ price: null, bias: null, rough: null });
    expect(spendHead({ ...spendFixture('all'), tako: { cost: 0, share: 0 }, projects: [] }, now).parts[0].text).toBe('Nothing from Tako yet');
  });

  it('rough above a spread of 2 or under 3 windows (api.md §43.3)', () => {
    expect(isRough({ perDollarWeek: 0.004, windows: 9, spread: 2 })).toBe(false);
    expect(isRough({ perDollarWeek: 0.004, windows: 9, spread: 2.1 })).toBe(true);
    expect(isRough({ perDollarWeek: 0.004, windows: 2, spread: 1.2 })).toBe(true);
    expect(spendHead({ ...spendFixture('week'), factor: { perDollarWeek: 0.004, windows: 1, spread: null } }, now).rough).toEqual({ note: null });
  });
});

describe('the rows (api.md §43.7)', () => {
  it('shares with one decimal and "≈", "< 0.1%" below without it; the headline in whole percents', () => {
    const row = (s: number) => rowShare(s, 'week');
    const head = (s: number) => headShare(s, 'today');
    expect([0.075, 0.029, 0.002, 0.03, 0.001, 0.000, 1.407].map(row)).toEqual(['≈ 7.5%', '≈ 2.9%', '≈ 0.2%', '≈ 3%', '≈ 0.1%', '< 0.1%', '≈ 140.7%']);
    expect([0.128, 0.332, 0.005, 1.407].map(head)).toEqual(['≈ 13%', '≈ 33%', '≈ 0.5%', '≈ 141%']);
    // Halves round up: 0.145 * 100 is 14.499… in floating point, and the headline read 14% beside 0.135's 14%.
    expect([0.135, 0.145, 0.285, 0.565, 1.005].map(head)).toEqual(['≈ 14%', '≈ 15%', '≈ 29%', '≈ 57%', '≈ 101%']);
  });

  it('over 30 days and all time in weekly windows: rows to two decimals, the headline to one', () => {
    expect([0.922, 0.1, 0.012, 0.001].map((s) => rowShare(s, '30d'))).toEqual([
      '≈ 0.92 weekly windows', '≈ 0.10 weekly windows', '≈ 0.01 weekly windows', '< 0.01 weekly windows',
    ]);
    expect([1.563, 1, 0.538, 0.05].map((s) => headShare(s, 'all'))).toEqual([
      '≈ 1.6 weekly windows', '≈ 1.0 weekly windows', '≈ 0.5 weekly windows', '< 0.1 weekly windows',
    ]);
  });

  it('a project: share, dollars muted, its part of Tako\'s dollars, its runs', () => {
    const week = spendFixture('week');
    expect(projectWords(week.projects[0], week.tako.cost, 'week')).toEqual({ main: '≈ 7.9%', details: ['$19.60', "59% of Tako's", '4 runs'] });
    expect(projectWords(week.projects[1], week.tako.cost, 'week').details).toEqual(['$8.30', "25% of Tako's", '1 run']);
    const all = spendFixture('all');
    expect(projectWords(all.projects[0], all.tako.cost, 'all').main).toBe('≈ 0.92 weekly windows');
    const unknown = spendFixture('unknown');
    expect(projectWords(unknown.projects[0], unknown.tako.cost, 'week')).toEqual({ main: '$19.60', details: ["59% of Tako's", '4 runs'] });
  });

  it('an agent: uses, and stage and subagent dollars only when it was both', () => {
    const words = (a: Partial<SpendAgent>) => agentWords(agent(a), 'week');
    expect(words({ cost: 7.1, share: 0.029, uses: 5, stage: 5.9, subagent: 1.2 }).details).toEqual(['≈ $7.10', '5 uses', 'stage ≈ $5.90', 'subagent ≈ $1.20']);
    expect(words({ cost: 6.3, share: 0.026, uses: 3, stage: 6.3, subagent: 0 }).details).toEqual(['$6.30', '3 uses']);
    expect(words({ cost: 0.4, share: 0.002, uses: 1, stage: 0, subagent: 0.4 })).toEqual({ main: '≈ 0.2%', details: ['≈ $0.40', '1 use', 'subagent'] });
    expect(words({ cost: 0.4, share: null, uses: 6, stage: 0, subagent: 0.4 })).toEqual({ main: '≈ $0.40', details: ['6 uses', 'subagent'] });
    expect(agentName('claude')).toBe('Claude (main thread)');
  });

  it('Spend keeps the server\'s order; Name sorts projects and agents by the name shown', () => {
    const { projects } = spendFixture('week');
    expect(sortSpend(projects, 'spend').map((p) => p.name)).toEqual(['shop', 'notes', 'blog']);
    const byName = sortSpend(projects, 'name');
    expect(byName.map((p) => p.name)).toEqual(['blog', 'notes', 'shop']);
    expect(byName[2].agents.map((a) => agentName(a.agent))).toEqual(['backend-engineer', 'Claude (main thread)', 'echoer', 'frontend-engineer', 'qa-engineer']);
    expect(projects[0].agents[0].agent).toBe('backend-engineer'); // not sorted in place
  });

  it('the gaps line says only what was left out', () => {
    expect(gapsLine({ imported: 2, unsplit: 1 })).toBe('Not counted: 2 imported runs (no cost recorded). 1 execution counted wholly for its agent, not split by subagent (an older stream).');
    expect(gapsLine({ imported: 1, unsplit: 0 })).toBe('Not counted: 1 imported run (no cost recorded).');
    expect(gapsLine({ imported: 0, unsplit: 0 })).toBeNull();
    // An unsplit execution is counted, for its agent as a whole: not under "Not counted".
    expect(gapsLine({ imported: 0, unsplit: 2 })).toBe('2 executions counted wholly for their agents, not split by subagent (older streams).');
  });
});
