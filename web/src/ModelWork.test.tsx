// Model and effort in the UI (api.md §24.6, ADR-024): the chat's pickers and what they send, the switch note, the real
// model after each turn, an unknown model, New run's and Start's choice per stage, the builder's agent details, old runs.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import { ChatView } from './ChatView';
import type { AnswerMore, ChatBody, NewRunBody, StartBody, TakoEvent } from './contract';
import type { Server, Source } from './data';
import { fixtureReply, fixtureServer, fixtureSource } from './fixtureSource';
import { fold } from './fold';
import { SWITCH_NOTE } from './models';
import { ev, recorded, serve } from './fixtures.test-util';
import { runHref } from './url';

const NOTES = '-Users-you-dev-notes';

/** The chat of `events` (a `solo` run's), every E5 and E16 noted. */
function chat(events: TakoEvent[], canContinue = false) {
  const { graph } = recorded('solo-model-switch');
  const answers: AnswerMore[] = [];
  const chats: ChatBody[] = [];
  const view = fold(graph, events).blocks.get('work')!;
  render(
    <aside data-panel>
      <ChatView
        block="work" exec={1} events={events} view={view} firstMessage="Why does login fail?" reopen={0} sentFor={null}
        canContinue={canContinue} root={null} open={() => () => {}} loadFile={() => Promise.resolve(null)} attachmentUrl={() => null}
        onAnswer={(_c, _w, more) => { answers.push(more ?? {}); return Promise.resolve(true); }}
        onContinue={(body) => { chats.push(body); return Promise.resolve(true); }}
        onInterrupt={() => Promise.resolve(true)}
      />
    </aside>,
  );
  return { answers, chats };
}
const picker = (name: string) => screen.getByRole<HTMLSelectElement>('combobox', { name });
const say = (text: string) => {
  fireEvent.change(screen.getByRole('textbox', { name: 'Your message' }), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
};

describe('the chat: model and effort (api.md §24.6)', () => {
  it('shows the chat\'s current model and effort near the input, and each turn\'s real model', () => {
    chat(recorded('solo-model-switch').events);
    expect(picker('Model').value).toBe('opus');
    expect(picker('Effort').value).toBe('max');
    expect(picker('Model').getAttribute('title')).toBe('last turn: claude-opus-5-5');
    expect(picker('Effort').getAttribute('title')).toBe('as asked; Claude Code does not report the effort it used.');
    const turns = [...document.querySelectorAll('li')].map((li) => li.textContent ?? '').filter((t) => t.startsWith('Turn'));
    expect(turns[0]).toContain('claude-haiku-5-5');
    expect(turns[1]).toContain('claude-opus-5-5');
  });

  it('a change goes with the next message, with the note; an unchanged picker sends nothing', async () => {
    const { answers } = chat(recorded('solo-model-switch').events);
    expect(screen.queryByText(SWITCH_NOTE)).toBeNull();
    fireEvent.change(picker('Model'), { target: { value: 'sonnet' } });
    expect(screen.getByText(SWITCH_NOTE)).toBeTruthy();
    fireEvent.change(picker('Effort'), { target: { value: '#none' } });
    say('Smaller now.');
    await waitFor(() => expect(answers).toHaveLength(1));
    expect(answers[0]).toMatchObject({ text: 'Smaller now.', model: 'sonnet', effort: null });
  });

  it('nothing changed: no model or effort in the body, no note', async () => {
    const { answers } = chat(recorded('solo-model-switch').events);
    fireEvent.change(picker('Effort'), { target: { value: 'max' } }); // the current one
    expect(screen.queryByText(SWITCH_NOTE)).toBeNull();
    say('Go on.');
    await waitFor(() => expect(answers).toHaveLength(1));
    expect('model' in answers[0] || 'effort' in answers[0]).toBe(false);
  });

  it('"Other…" takes a full id', async () => {
    const { answers } = chat(recorded('solo-model-switch').events);
    fireEvent.change(picker('Model'), { target: { value: '#other' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Model: other' }), { target: { value: 'claude-opus-4-1' } });
    say('Try the older one.');
    await waitFor(() => expect(answers).toHaveLength(1));
    expect(answers[0].model).toBe('claude-opus-4-1');
  });

  it('Continue as chat (E16) carries them too', async () => {
    const { events } = recorded('solo-model-switch');
    const done = [...events, ev({ seq: 7, type: 'human-answered', block: 'work', exec: 1, waiting: 6, choice: 'accept' }), ev({ seq: 8, type: 'block-finished', block: 'work', exec: 1, model: 'claude-opus-5-5' })];
    const { chats } = chat(done, true);
    fireEvent.click(screen.getByRole('button', { name: 'Continue as chat' }));
    fireEvent.change(picker('Model'), { target: { value: 'haiku' } });
    fireEvent.change(picker('Effort'), { target: { value: 'low' } });
    say('One more thing.');
    await waitFor(() => expect(chats).toHaveLength(1));
    expect(chats[0]).toMatchObject({ text: 'One more thing.', model: 'haiku', effort: 'low' });
  });

  it('disabled while Claude works', () => {
    chat(recorded('solo-model-switch').events.slice(0, 5));
    expect(picker('Model').disabled).toBe(true);
    expect(picker('Effort').disabled).toBe(true);
  });

  it('an old chat records none: the pickers show "—", no turn line names a model', () => {
    chat(recorded('solo-chat').events);
    expect(picker('Model').value).toBe('#inherit');
    expect(picker('Model').selectedOptions[0].textContent).toBe('—');
    expect(picker('Effort').selectedOptions[0].textContent).toBe('—');
    // The pickers list models by full id; nothing else names one.
    const page = document.body.cloneNode(true) as HTMLElement;
    page.querySelectorAll('select').forEach((x) => x.remove());
    expect(page.textContent).not.toContain('claude-');
  });
});

describe('an unknown model, on the recorded server (api.md §24.4 step 5)', () => {
  let ms = 0;
  beforeEach(() => {
    ms = fixtureReply.ms;
    fixtureReply.ms = 10;
    window.history.replaceState(null, '', runHref(NOTES, 'solo-model-switch'));
  });
  afterEach(() => {
    fixtureReply.ms = ms;
  });

  it('the turn fails plainly, once, and the picker opens on the name', async () => {
    render(<App connectTo={() => Promise.resolve(fixtureServer())} />);
    const talk = await screen.findByRole('region', { name: 'Conversation' });
    fireEvent.change(await within(talk).findByRole('combobox', { name: 'Model' }), { target: { value: '#other' } });
    fireEvent.change(within(talk).getByRole('textbox', { name: 'Model: other' }), { target: { value: 'opsu' } });
    fireEvent.change(within(talk).getByRole('textbox', { name: 'Your message' }), { target: { value: 'Again.' } });
    fireEvent.click(within(talk).getByRole('button', { name: 'Send' }));
    const said = 'Claude Code does not know the model "opsu". Pick another model.';
    await waitFor(() => expect(within(talk).getAllByText(said, { exact: false })).toHaveLength(1));
    const other = within(talk).getByRole<HTMLInputElement>('textbox', { name: 'Model: other' });
    expect(other.value).toBe('opsu');
    expect(other.getAttribute('aria-invalid')).toBe('true');
  });
});

const newRunPanel = async () => within(await screen.findByRole('complementary', { name: /^New run in / }));
function capture() {
  const sent: NewRunBody[] = [];
  const real = fixtureServer();
  const server: Server = { ...real, createRun: (p, body) => { sent.push(body); return real.createRun(p, body); } };
  render(<App connectTo={() => Promise.resolve(server)} />);
  return sent;
}

describe('New run: model and effort (api.md §24.6)', () => {
  beforeEach(() => window.history.replaceState(null, '', '/'));

  it('Just Claude: the two pickers, from settings; a choice goes into `stages.work`', async () => {
    const sent = capture();
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = await newRunPanel();
    await waitFor(() => expect(panel.getByRole<HTMLSelectElement>('combobox', { name: 'Model' }).selectedOptions[0].textContent).toBe('default (sonnet)'));
    expect(panel.getByRole<HTMLSelectElement>('combobox', { name: 'Effort' }).selectedOptions[0].textContent).toBe('default');
    fireEvent.change(panel.getByRole('combobox', { name: 'Model' }), { target: { value: 'opus' } });
    fireEvent.change(panel.getByRole('combobox', { name: 'Effort' }), { target: { value: 'high' } });
    fireEvent.change(panel.getByRole('textbox', { name: 'Task' }), { target: { value: 'Fix the typo' } });
    fireEvent.click(panel.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].stages).toEqual({ work: { model: 'opus', effort: 'high' } });
  });

  it('Just Claude untouched: no `stages`', async () => {
    const sent = capture();
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = await newRunPanel();
    fireEvent.change(panel.getByRole('textbox', { name: 'Task' }), { target: { value: 'Fix the typo' } });
    fireEvent.click(panel.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect('stages' in sent[0]).toBe(false);
  });

  it('a pipeline: one general row; "Per stage…" opens a row per stage from the agent file; changed rows go into `stages`', async () => {
    const sent = capture();
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = await newRunPanel();
    fireEvent.change(panel.getByRole('combobox', { name: 'Pipe' }), { target: { value: 'bugfix' } });
    fireEvent.change(panel.getByRole('combobox', { name: 'Builder' }), { target: { value: 'backend-engineer' } });
    const toggle = await panel.findByRole('button', { name: 'Per stage…' });
    expect(panel.getByRole<HTMLSelectElement>('combobox', { name: 'Model' }).selectedOptions[0].textContent).toBe('from agent files');
    expect(panel.getByRole<HTMLSelectElement>('combobox', { name: 'Effort' }).selectedOptions[0].textContent).toBe('from agent files');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(panel.queryByRole('combobox', { name: 'Model of fix' })).toBeNull();
    fireEvent.click(toggle);
    const fold = panel.getByRole('button', { name: 'Per stage…' }).parentElement!;
    const model = (block: string) => within(fold).getByRole<HTMLSelectElement>('combobox', { name: `Model of ${block}` });
    const effort = (block: string) => within(fold).getByRole<HTMLSelectElement>('combobox', { name: `Effort of ${block}` });
    await waitFor(() => expect(model('fix').selectedOptions[0].textContent).toBe('from agent file (opus)'));
    expect(effort('fix').selectedOptions[0].textContent).toBe('from agent file (high)');
    expect(model('review').selectedOptions[0].textContent).toBe('from agent file (sonnet)');
    expect(effort('review').selectedOptions[0].textContent).toBe('from agent file (default)');
    expect([...fold.querySelectorAll('[data-stage]')].map((r) => r.getAttribute('data-stage'))).toEqual(['fix', 'review', 'qa']);

    fireEvent.change(model('review'), { target: { value: 'haiku' } });
    fireEvent.change(effort('qa'), { target: { value: '#none' } });
    fireEvent.change(effort('fix'), { target: { value: 'high' } }); // what the agent file says: no change
    expect(panel.getByRole('button', { name: /^Per stage…/ }).textContent).toBe('Per stage… · 2 stages changed');

    fireEvent.change(panel.getByRole('textbox', { name: 'Task' }), { target: { value: 'TKT-1: totals' } });
    fireEvent.click(panel.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].stages).toEqual({ review: { model: 'haiku' }, qa: { effort: null } });
  });

  it('a stage switched off stays in the fold, greyed out and saying so', async () => {
    capture();
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = await newRunPanel();
    fireEvent.change(panel.getByRole('combobox', { name: 'Pipe' }), { target: { value: 'bugfix' } });
    fireEvent.change(panel.getByRole('combobox', { name: 'Builder' }), { target: { value: 'backend-engineer' } });
    fireEvent.click(await panel.findByRole('button', { name: 'Per stage…' }));
    const explain = panel.getByRole<HTMLInputElement>('switch', { name: 'explain' });
    if (!explain.checked) fireEvent.click(explain);
    // E38's answer lists explain (the estimate line's title has a line per stage)...
    const explainEstimated = () => [...document.querySelectorAll('p[title]')].some((p) => /^explain \(/m.test(p.getAttribute('title') ?? ''));
    await waitFor(() => expect(explainEstimated()).toBe(true));
    fireEvent.click(explain);
    // ...and once it is asked again without explain and has answered, the row stays, off.
    await waitFor(() => expect(explainEstimated()).toBe(false));
    expect(document.querySelector('[data-stage="explain"]')?.textContent).toContain('explain · claude · off');
  });
});

describe('Start (E4): model and effort per stage', () => {
  it('the run\'s stages with their agent files; changed rows go into E4\'s `stages`', async () => {
    window.history.replaceState(null, '', '/?run=bugfix-tkt-1288');
    const real = fixtureSource();
    const bodies: StartBody[] = [];
    const watched: Source = { ...real, start: (id, body) => { bodies.push(body); return real.start(id, body); } };
    render(<App connectTo={() => Promise.resolve(serve(watched))} />);
    const panel = within(await screen.findByRole('complementary', { name: 'Start bugfix' }));
    fireEvent.click(panel.getByRole('button', { name: 'Per stage…' }));
    const fold = panel.getByRole('button', { name: 'Per stage…' }).parentElement!;
    expect([...fold.querySelectorAll('[data-stage] > span')].map((r) => r.textContent))
      .toEqual(['fix · backend-engineer', 'review · /code-review', 'qa · qa-engineer', 'explain · /walkthrough · off']);
    const model = within(fold).getByRole<HTMLSelectElement>('combobox', { name: 'Model of fix' });
    await waitFor(() => expect(model.selectedOptions[0].textContent).toBe('from agent file (opus)'));
    fireEvent.change(model, { target: { value: 'sonnet' } });
    fireEvent.click(panel.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0].stages).toEqual({ fix: { model: 'sonnet' } });
  });
});

describe('a run with models: cards and details (api.md §24.6)', () => {
  it('the card says what each stage asked and ran; its details say where each value came from', async () => {
    window.history.replaceState(null, '', runHref(NOTES, 'bugfix-stage-models'));
    render(<App connectTo={() => Promise.resolve(fixtureServer())} />);
    await waitFor(() => expect(document.querySelector('[data-id="fix"] [data-model]')?.textContent).toBe('opus 5.5 · high'));
    expect(document.querySelector('[data-id="review"] [data-model]')?.textContent).toBe('sonnet');
    expect(document.querySelector('[data-id="qa"] [data-model]')).toBeNull();
    fireEvent.click(document.querySelector<HTMLElement>('.react-flow__node[data-id="fix"]')!);
    const details = await screen.findByRole('complementary', { name: 'Details of fix' });
    expect(details.querySelector('[data-model]')?.textContent).toBe('Model: claude-opus-5-5 (asked: opus, this run) · Effort: high (asked, this run)');
  });

  it('an old run shows no model or effort anywhere', async () => {
    window.history.replaceState(null, '', '/?run=bugfix-tkt-1234');
    render(<App connectTo={() => Promise.resolve(fixtureServer())} />);
    await waitFor(() => expect(document.querySelector('.react-flow__node[data-id="fix"]')).not.toBeNull());
    expect(document.querySelector('[data-model]')).toBeNull();
    fireEvent.click(document.querySelector<HTMLElement>('.react-flow__node[data-id="fix"]')!);
    const details = await screen.findByRole('complementary', { name: 'Details of fix' });
    expect(details.querySelector('[data-model]')).toBeNull();
  });
});
