// ADR-033 (api.md §34): draw what happened, and a run Claude conducts, on the recorded server (web/fixtures/solo-flow,
// web/fixtures/bugfix-conducted, web/fixtures/bugfix-subagents, web/fixtures/bugfix-tkt-1288).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import type { AnswerBody, NewRunBody, StartBody } from './contract';
import type { Server, Source } from './data';
import { fixtureReply, fixtureServer } from './fixtureSource';
import { BLOCK_W } from './layout';

const NOTES = '-Users-you-dev-notes';
const TAKO = '-Users-you-dev-Tako';

const open = (server: Server = fixtureServer()) => render(<App connectTo={() => Promise.resolve(server)} />);
/** The recorded server with one project's source changed by `wrap`. */
const wrapped = (project: string, wrap: (s: Source) => Source): Server => {
  const real = fixtureServer();
  const mine = wrap(real.runs(project));
  return { ...real, runs: (id) => (id === project ? mine : real.runs(id)) };
};
const node = (id: string) => document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`);
const inNode = async (id: string, label: string) => within(await waitFor(() => {
  const found = node(id)?.querySelector<HTMLElement>(`[aria-label="${label}"]`);
  if (!found) throw new Error(`no ${label} in ${id}`);
  return found;
}));
const card = (name: string) => screen.findByRole('listitem', { name: `Subagent ${name}` });
/** The calls a flow draws, as their buttons say them. */
const calls = (flow: { getAllByRole: (role: 'button') => HTMLElement[] }) => flow.getAllByRole('button').map((b) => b.getAttribute('aria-label'));
const back = async () => fireEvent.click(await screen.findByRole('button', { name: 'Back to pipeline' }));
const header = () => screen.getAllByRole('banner')[0];

let replyMs = 0;
const scrolled: Element[] = [];
/** The boxes scrolled with scrollTo: the chat's panel, never the page (ChatView `centreIn`). */
const scrolledTo: Element[] = [];
beforeEach(() => {
  window.history.replaceState(null, '', '/');
  window.sessionStorage.clear();
  replyMs = fixtureReply.ms;
  fixtureReply.ms = 60_000; // Claude never ends the turn by itself here
  scrolled.length = 0;
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled.push(this);
  };
  scrolledTo.length = 0;
  Element.prototype.scrollTo = function (this: Element) {
    scrolledTo.push(this);
  } as Element['scrollTo'];
});
afterEach(() => {
  fixtureReply.ms = replyMs;
});

describe('Just Claude: the chat\'s node holds its flow, open (api.md §34.1, §34.2)', () => {
  beforeEach(() => window.history.replaceState(null, '', `/?project=${NOTES}&run=solo-flow`));

  it('every call in stream order: side by side when they overlapped, rounds, the nested call inside its parent, "turn N"', async () => {
    open();
    await back();
    const flow = await inNode('work', 'Flow of work');
    await waitFor(() => expect(calls(flow)).toEqual([
      'explorer · done',
      'software-architect · done',
      'constraint-challenger · done',
      'react-engineer · done',
      'explorer · done',
      'frontend-qa · done',
      'react-engineer · round 2 · done',
      'frontend-qa · round 2 · done',
    ]));
    expect([...flow.getAllByText(/^turn \d$/)].map((l) => l.textContent)).toEqual(['turn 1', 'turn 2']);
    // Side by side: one column, one under the other.
    const box = (name: string, n = 0) => flow.getAllByRole('button', { name })[n].parentElement!;
    expect(box('constraint-challenger · done').style.left).toBe(box('software-architect · done').style.left);
    // Nested: inside its parent's box, its round counted among its caller's calls.
    expect(box('react-engineer · done').contains(box('explorer · done', 1))).toBe(true);
    // Tokens and time once ended; the job is the tooltip.
    expect(flow.getAllByRole('button', { name: 'explorer · done' })[0].textContent).toContain('✓ done · 15.2k tokens · 8s');
    expect(flow.getAllByRole('button', { name: 'explorer · done' })[0].getAttribute('title')).toBe('Find the checkout code');
    // The node grows to fit; no child lines and no toggle on a Just Claude chat.
    expect(Number.parseFloat(node('work')!.style.width)).toBeGreaterThan(BLOCK_W);
    expect(node('work')!.querySelector('[aria-label="Subagents of work"]')).toBeNull();
    expect(within(node('work')!).queryByRole('button', { name: /flow of work/ })).toBeNull();
  });

  it('a click on a call opens the chat scrolled to its card, marked', async () => {
    open();
    await back();
    const flow = await inNode('work', 'Flow of work');
    fireEvent.click(await flow.findByRole('button', { name: 'constraint-challenger · done' }));
    const challenger = await card('constraint-challenger');
    await waitFor(() => expect(challenger.className).toContain('marked'));
    expect(scrolledTo).toContain(challenger.closest('[data-panel]'));
    expect(scrolled).not.toContain(challenger); // the panel scrolls, not the page
  });
});

describe('the full-width chat: its flow as a band above the chat (api.md §34.2)', () => {
  beforeEach(() => window.history.replaceState(null, '', `/?project=${NOTES}&run=solo-flow`));

  it('opening the run shows it: every call, open; a call opens its card; closed, it stays closed for the tab', async () => {
    const first = open();
    const band = within(await screen.findByRole('region', { name: 'Agent calls' }));
    const toggle = band.getByRole('button', { name: /Agent calls · 8/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const flow = within(await band.findByRole('group', { name: 'Flow' }));
    expect(calls(flow)).toHaveLength(8);
    fireEvent.click(flow.getByRole('button', { name: 'frontend-qa · round 2 · done' }));
    const qa = await waitFor(() => screen.getAllByRole('listitem', { name: 'Subagent frontend-qa' })[1]);
    await waitFor(() => expect(qa.className).toContain('marked'));
    fireEvent.click(toggle);
    expect(band.queryByRole('group', { name: 'Flow' })).toBeNull();
    first.unmount();
    cleanup();
    open();
    const again = within(await screen.findByRole('region', { name: 'Agent calls' }));
    expect(again.getByRole('button', { name: /Agent calls/ }).getAttribute('aria-expanded')).toBe('false');
  });

  it('an open question comes into view whole, its last field too, by scrolling the chat\'s panel only', async () => {
    window.history.replaceState(null, '', `/?project=${NOTES}&run=solo-question`);
    const asked: { box: Element; top: number }[] = [];
    Element.prototype.scrollTo = function (this: Element, to?: ScrollToOptions | number) {
      if (typeof to === 'object') asked.push({ box: this, top: to.top ?? 0 });
    } as Element['scrollTo'];
    const real = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      if (this.hasAttribute('data-ask-open')) return new DOMRect(0, 800, 600, 500); // 800 to 1300: below the fold
      if (this.hasAttribute('data-panel')) return new DOMRect(0, 100, 600, 800); // 100 to 900
      return real.call(this);
    };
    try {
      open();
      const q = await screen.findByRole('group', { name: 'Claude asks you' });
      await waitFor(() => expect(asked).toContainEqual({ box: q.closest('[data-panel]'), top: 400 }));
      expect(scrolled).not.toContain(q);
    } finally {
      Element.prototype.getBoundingClientRect = real;
    }
  });

  it('a chat with no agent calls has no band', async () => {
    window.history.replaceState(null, '', `/?project=${NOTES}&run=solo-question`);
    open();
    await screen.findByRole('group', { name: 'Claude asks you' });
    expect(screen.queryByRole('region', { name: 'Agent calls' })).toBeNull();
  });
});

describe('a pipeline stage: the strip stays, "Show flow" opens the flow in the node (api.md §34.2)', () => {
  beforeEach(() => window.history.replaceState(null, '', `/?project=${NOTES}&run=bugfix-subagents`));

  it('Show flow draws every call instead of the 3 lines; Hide flow puts the lines back; the choice is kept for the tab', async () => {
    const first = open();
    const show = await waitFor(() => within(node('review')!).getByRole('button', { name: 'Show flow of review' }));
    expect(show.getAttribute('aria-expanded')).toBe('false');
    const short = Number.parseFloat(node('review')!.style.height);
    fireEvent.click(show);
    const flow = await inNode('review', 'Flow of review');
    expect(calls(flow)).toHaveLength(5);
    expect(node('review')!.querySelector('[aria-label="Subagents of review"]')).toBeNull();
    await waitFor(() => expect(Number.parseFloat(node('review')!.style.height)).toBeGreaterThan(short));
    // The other stage keeps its lines.
    expect(node('fix')!.querySelector('[aria-label="Subagents of fix"]')).not.toBeNull();
    // Kept for this tab: open again after a reload.
    first.unmount();
    cleanup();
    open();
    await inNode('review', 'Flow of review');
    fireEvent.click(within(node('review')!).getByRole('button', { name: 'Hide flow of review' }));
    await inNode('review', 'Subagents of review');
    expect(node('review')!.querySelector('[aria-label="Flow of review"]')).toBeNull();
  });

  it('a stage with one call has no "Show flow": its flow would repeat its one line', async () => {
    open();
    await inNode('fix', 'Subagents of fix');
    await inNode('review', 'Subagents of review');
    expect(within(node('fix')!).queryByRole('button', { name: /flow of fix/ })).toBeNull();
  });
});

describe('a run Claude conducts (api.md §34.4 to §34.8)', () => {
  beforeEach(() => window.history.replaceState(null, '', `/?project=${NOTES}&run=bugfix-conducted`));

  it('the pipeline canvas, each state inferred from the session: dashed, "inferred", rounds; a skip is exact', async () => {
    open();
    await back();
    await waitFor(() => expect(node('qa')?.textContent).toContain('done · inferred'));
    expect(node('qa')!.textContent).toContain('round 2');
    expect(node('qa')!.querySelector('[data-status]')?.hasAttribute('data-inferred')).toBe(true);
    expect(node('loop:1')!.textContent).toContain('round 2 of 3');
    expect(node('approve')!.textContent).toContain('waits for you · inferred');
    expect(node('explain')!.textContent).toContain('skipped');
    expect(node('explain')!.querySelector('[data-status]')?.hasAttribute('data-inferred')).toBe(false);
    // The conductor's chat is not drawn as a block: the canvas is the pipeline's.
    expect(node('conductor')).toBeNull();
  });

  it('the header: Claude conducts, the calls not in the pipeline counted; Stop but no Pause', async () => {
    open();
    await back();
    const head = within(header());
    await waitFor(() => expect(head.getByRole('button', { name: '1 call not in the pipeline' })).toBeTruthy());
    expect(head.getByRole('button', { name: 'Claude conducts' })).toBeTruthy();
    expect(head.getByText('Claude decides the order. Stage states are inferred from its agent calls.')).toBeTruthy();
    expect(head.getByRole('button', { name: 'Pipeline' }).getAttribute('aria-pressed')).toBe('true');
    expect(head.getByRole('button', { name: 'Stop' })).toBeTruthy();
    expect(head.queryByRole('button', { name: 'Pause' })).toBeNull();
  });

  it('What happened: the session\'s flow, the extra call marked; a call opens the chat at its card', async () => {
    open();
    await back();
    fireEvent.click(await within(header()).findByRole('button', { name: 'What happened' }));
    const flow = within(await screen.findByRole('group', { name: 'What happened' }));
    await waitFor(() => expect(calls(flow)).toEqual([
      'explorer · done · not in the pipeline',
      'stage-fix · done', 'stage-review · done', 'stage-qa · done',
      'stage-fix · round 2 · done', 'stage-review · round 2 · done', 'stage-qa · round 2 · done',
    ]));
    expect(document.querySelector('.react-flow')).toBeNull();
    fireEvent.click(flow.getByRole('button', { name: 'stage-review · done' }));
    const review = await screen.findAllByRole('listitem', { name: 'Subagent stage-review' });
    await waitFor(() => expect(review[0].className).toContain('marked'));
  });

  it('a stage clicked on the canvas opens the conductor\'s chat at its last call; the gate is the chat\'s question', async () => {
    const answers: AnswerBody[] = [];
    open(wrapped(NOTES, (s) => ({ ...s, answer: (id, body) => { answers.push(body); return s.answer(id, body); } })));
    await back();
    // Its calls read: the click opens the chat at the last one.
    await waitFor(() => expect(node('qa')?.textContent).toContain('done · inferred'));
    fireEvent.click(within(node('qa')!).getByText('stage qa'));
    await waitFor(() => expect(screen.getAllByRole('listitem', { name: 'Subagent stage-qa' })[1]?.className).toContain('marked'));
    // The gate: AskUserQuestion, its question beginning "approve: ", offers Approve and Reject only.
    const q = await screen.findByRole('group', { name: 'Claude asks you' });
    expect(within(q).getAllByRole('button').map((b) => b.textContent)).toEqual(['Approve', 'Reject']);
    expect(within(q).queryByRole('radio')).toBeNull();
    expect(within(q).queryByRole('textbox')).toBeNull();
    fireEvent.click(within(q).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(answers).toHaveLength(1));
    expect(answers[0]).toMatchObject({ waiting: 5, choice: 'allow', answers: { 'approve: Approve the fix? QA says clean after round 2.': 'Approve' } });
    const strip = within(screen.getByRole('navigation', { name: 'Pipeline' }));
    await waitFor(() => expect(strip.getByRole('button', { name: /approve/ }).textContent).toContain('approve · approved'));
    // No run again from a stage: an inferred state is no place to restart from.
    expect(screen.queryByRole('button', { name: /^Run again/ })).toBeNull();
  });
});

describe('a conducted run in the full-width chat (api.md §34.6)', () => {
  beforeEach(() => window.history.replaceState(null, '', `/?project=${NOTES}&run=bugfix-conducted`));

  it('a stage\'s chip opens the chat at its last call; the gate\'s chip at its question', async () => {
    open();
    const strip = within(await screen.findByRole('navigation', { name: 'Pipeline' }));
    await waitFor(() => expect(strip.getByRole('button', { name: /^review · / }).textContent).toContain('done · inferred'));
    fireEvent.click(strip.getByRole('button', { name: /^review · / }));
    await waitFor(() => expect(screen.getAllByRole('listitem', { name: 'Subagent stage-review' })[1]?.className).toContain('marked'));
    expect(screen.getByRole('button', { name: 'Back to pipeline' })).toBeTruthy();
    fireEvent.click(strip.getByRole('button', { name: /^approve · waits for you/ }));
    expect(within(await screen.findByRole('group', { name: 'Claude asks you' })).getByRole('button', { name: 'Approve' })).toBeTruthy();
  });

  it('"What happened" leaves the full-width chat for the session\'s flow, the chat at the side', async () => {
    open();
    await screen.findByRole('button', { name: 'Back to pipeline' });
    fireEvent.click(within(header()).getByRole('button', { name: 'What happened' }));
    expect(await screen.findByRole('group', { name: 'What happened' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Back to pipeline' })).toBeNull();
    expect(screen.getByRole('complementary', { name: 'Details of conductor' })).toBeTruthy();
  });
});

describe('Approve and Reject on the conducted run\'s gate card (api.md §34.6)', () => {
  beforeEach(() => window.history.replaceState(null, '', `/?project=${NOTES}&run=bugfix-conducted`));

  it.each(['Approve', 'Reject'] as const)('%s answers the conductor\'s open question with that option (E5 allow); the chat shows the same question', async (label) => {
    const answers: AnswerBody[] = [];
    open(wrapped(NOTES, (s) => ({ ...s, answer: (id, body) => { answers.push(body); return s.answer(id, body); } })));
    expect(await screen.findByRole('group', { name: 'Claude asks you' })).toBeTruthy(); // the chat's question
    await back();
    const gate = within(await waitFor(() => {
      const n = node('approve');
      if (!n?.querySelector('button')) throw new Error('no buttons on the gate yet');
      return n;
    }));
    fireEvent.click(gate.getByRole('button', { name: label }));
    fireEvent.click(gate.getByRole('button', { name: label })); // a double click answers once
    await waitFor(() => expect(answers).toHaveLength(1));
    expect(answers[0]).toEqual({ waiting: 5, choice: 'allow', answers: { 'approve: Approve the fix? QA says clean after round 2.': label } });
    await waitFor(() => expect(node('approve')?.textContent).toContain(label === 'Approve' ? '✓approved' : '✕rejected'));
    expect(within(node('approve')!).queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  it('only a waiting gate has them; no other card acts', async () => {
    open();
    await back();
    await waitFor(() => expect(node('qa')?.textContent).toContain('done · inferred'));
    expect(within(node('qa')!).queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(within(node('approve')!).getByRole('button', { name: 'Reject' })).toBeTruthy();
  });
});

describe('Start and New run offer Claude conducts (api.md §34.4)', () => {
  it('Start: the switch; E4 says conductor session; the run then draws its states inferred', async () => {
    window.history.replaceState(null, '', `/?project=${TAKO}&run=bugfix-tkt-1288`);
    const bodies: StartBody[] = [];
    open(wrapped(TAKO, (s) => ({ ...s, start: (id, body) => { bodies.push(body); return s.start(id, body); } })));
    const panel = within(await screen.findByRole('complementary', { name: 'Start bugfix' }));
    expect(panel.getByText('Claude decides the order. Stage states are inferred from its agent calls.')).toBeTruthy();
    fireEvent.click(panel.getByRole('radio', { name: 'Claude conducts (status inferred)' }));
    fireEvent.click(panel.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ conductor: 'session', skipped: ['explain'] });
    expect(bodies[0]).not.toHaveProperty('stages');
    await waitFor(() => expect(within(header()).getByRole('button', { name: 'Claude conducts' })).toBeTruthy());
  });

  it('Start: a budget is refused in plain words before Start', async () => {
    window.history.replaceState(null, '', `/?project=${TAKO}&run=bugfix-tkt-1288`);
    open();
    const panel = within(await screen.findByRole('complementary', { name: 'Start bugfix' }));
    fireEvent.click(panel.getByRole('radio', { name: 'Claude conducts (status inferred)' }));
    fireEvent.click(panel.getByText('Budget (optional)'));
    fireEvent.change(panel.getByRole('spinbutton', { name: 'Pause at % of the 5-hour window' }), { target: { value: '45' } });
    expect(panel.getByRole('alert').textContent).toBe('A budget needs Tako as conductor; the session\'s cost shows live.');
    expect(panel.getByRole<HTMLButtonElement>('button', { name: 'Start' }).disabled).toBe(true);
  });

  it('New run: Claude conducting switches the chat blocks off and says why', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = within(await screen.findByRole('complementary', { name: /^New run in / }));
    fireEvent.click(panel.getByText('Options'));
    fireEvent.change(panel.getByRole('combobox', { name: 'Pipe' }), { target: { value: 'bugfix' } });
    const explain = await panel.findByRole<HTMLInputElement>('switch', { name: 'explain' });
    fireEvent.click(explain); // on, as Tako may run it
    expect(explain.checked).toBe(true);
    fireEvent.click(panel.getByRole('radio', { name: 'Claude conducts (status inferred)' }));
    expect([explain.checked, explain.disabled]).toEqual([false, true]);
    expect(panel.getByText('Chat blocks are off when Claude conducts: you talk to the conductor instead.')).toBeTruthy();
    fireEvent.click(panel.getByRole('radio', { name: 'Tako conducts' }));
    expect([explain.checked, explain.disabled]).toEqual([true, false]);
  });

  it('New run: offered for a pipeline, not for Just Claude; E11 says conductor session', async () => {
    const sent: NewRunBody[] = [];
    const real = fixtureServer();
    open({ ...real, createRun: (p, body) => { sent.push(body); return real.createRun(p, body); } });
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = within(await screen.findByRole('complementary', { name: /^New run in / }));
    fireEvent.click(panel.getByText('Options'));
    expect(panel.queryByRole('radio', { name: 'Claude conducts (status inferred)' })).toBeNull();
    fireEvent.change(panel.getByRole('combobox', { name: 'Pipe' }), { target: { value: 'bugfix' } });
    fireEvent.change(panel.getByRole('combobox', { name: 'Builder' }), { target: { value: 'backend-engineer' } });
    fireEvent.change(panel.getByRole('textbox', { name: 'Task' }), { target: { value: 'TKT-1400: totals round twice' } });
    fireEvent.click(await panel.findByRole('radio', { name: 'Claude conducts (status inferred)' }));
    // The general model is the session's: E11's `model` and `effort`, not `stages`.
    fireEvent.change(await panel.findByRole('combobox', { name: 'Model' }), { target: { value: 'opus' } });
    fireEvent.change(panel.getByRole('combobox', { name: 'Effort' }), { target: { value: 'high' } });
    expect(panel.queryByText('Claude conducts one session: pick one model and effort for the run.')).toBeNull();
    fireEvent.click(panel.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ template: 'bugfix', conductor: 'session', model: 'opus', effort: 'high' });
    expect(sent[0]).not.toHaveProperty('stages');
  });
});
