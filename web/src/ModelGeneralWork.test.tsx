// One general model choice with the per-stage list behind "Per stage…", the model list with specific models, and the
// run header's model words (the maintainer's feedback on ADR-024), on the recorded server.
import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import type { NewRunBody, StartBody } from './contract';
import type { Server, Source } from './data';
import { fixtureServer, fixtureSource } from './fixtureSource';
import { serve } from './fixtures.test-util';
import { runHref } from './url';

const NOTES = '-Users-you-dev-notes';
const newRunPanel = async () => within(await screen.findByRole('complementary', { name: /^New run in / }));
function capture() {
  const real = fixtureServer();
  const sent: NewRunBody[] = [];
  const server: Server = { ...real, createRun: (p, body) => { sent.push(body); return real.createRun(p, body); } };
  render(<App connectTo={() => Promise.resolve(server)} />);
  return sent;
}
const header = async () => (await screen.findAllByRole('banner'))[0];

describe('New run: one general choice, "Per stage…" behind it', () => {
  beforeEach(() => window.history.replaceState(null, '', '/'));

  it('the general choice fills every stage; a per-stage one overrides it', async () => {
    const sent = capture();
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = await newRunPanel();
    fireEvent.change(panel.getByRole('combobox', { name: 'Pipe' }), { target: { value: 'bugfix' } });
    fireEvent.change(panel.getByRole('combobox', { name: 'Builder' }), { target: { value: 'backend-engineer' } });
    fireEvent.click(await panel.findByRole('button', { name: 'Per stage…' }));
    await waitFor(() => expect(panel.getByRole('combobox', { name: 'Model of qa' })).toBeTruthy());
    fireEvent.change(panel.getByRole('combobox', { name: 'Model' }), { target: { value: 'claude-opus-5-5' } });
    fireEvent.change(panel.getByRole('combobox', { name: 'Effort' }), { target: { value: 'high' } });
    const review = panel.getByRole<HTMLSelectElement>('combobox', { name: 'Model of review' });
    expect(review.selectedOptions[0].textContent).toBe('as for every stage (Opus 5.5)');
    fireEvent.change(review, { target: { value: 'claude-haiku-5-5' } });
    fireEvent.change(panel.getByRole('textbox', { name: 'Task' }), { target: { value: 'TKT-1: totals' } });
    fireEvent.click(panel.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].stages).toEqual({
      fix: { model: 'claude-opus-5-5', effort: 'high' },
      review: { model: 'claude-haiku-5-5', effort: 'high' },
      qa: { model: 'claude-opus-5-5', effort: 'high' },
    });
  });

  it('Just Claude keeps its two pickers inline, with the specific models; a specific one is sent by its full id', async () => {
    const sent = capture();
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = await newRunPanel();
    const model = await panel.findByRole<HTMLSelectElement>('combobox', { name: 'Model' });
    expect([...model.options].map((o) => o.textContent)).toEqual([
      expect.stringMatching(/^default/), 'Opus 5.5 (claude-opus-5-5)', 'Sonnet 5.5 (claude-sonnet-5-5)', 'Haiku 5.5 (claude-haiku-5-5)',
      'Fable 5.2 (claude-fable-5-2)', 'Latest Opus (alias)', 'Latest Sonnet (alias)', 'Latest Haiku (alias)', 'Other…',
    ]);
    expect(panel.queryByRole('button', { name: /^Per stage/ })).toBeNull();
    fireEvent.change(model, { target: { value: 'claude-fable-5-2' } });
    fireEvent.change(panel.getByRole('textbox', { name: 'Task' }), { target: { value: 'Fix the typo' } });
    fireEvent.click(panel.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].stages).toEqual({ work: { model: 'claude-fable-5-2' } });
  });
});

describe('Start (E4): the general choice', () => {
  it('fills every stage of the run, the switched-off one too', async () => {
    window.history.replaceState(null, '', '/?run=bugfix-tkt-1288');
    const real = fixtureSource();
    const bodies: StartBody[] = [];
    const watched: Source = { ...real, start: (id, body) => { bodies.push(body); return real.start(id, body); } };
    render(<App connectTo={() => Promise.resolve(serve(watched))} />);
    const panel = within(await screen.findByRole('complementary', { name: 'Start bugfix' }));
    fireEvent.change(panel.getByRole('combobox', { name: 'Effort' }), { target: { value: 'low' } });
    expect(within(await header()).getByRole('button', { name: 'Model and effort: from agent files · low' })).toBeTruthy();
    fireEvent.click(panel.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0].stages).toEqual({ fix: { effort: 'low' }, review: { effort: 'low' }, qa: { effort: 'low' }, explain: { effort: 'low' } });
  });
});

describe('the run header\'s model and effort, always in view', () => {
  it('a chat: the real model of its last turn, the ask in the tooltip; a click opens the chat', async () => {
    window.history.replaceState(null, '', runHref(NOTES, 'solo-model-switch'));
    render(<App connectTo={() => Promise.resolve(fixtureServer())} />);
    const words = await within(await header()).findByRole('button', { name: 'Model and effort: Opus 5.5 · max' });
    expect(words.getAttribute('title')).toBe('Asked for opus; the last turn ran claude-opus-5-5.');
    fireEvent.click(words);
    expect(within(await screen.findByRole('region', { name: 'Conversation' })).getByRole('combobox', { name: 'Model' })).toBeTruthy();
  });

  it('a started pipeline with stages that differ: "mixed", the stages in the tooltip, words only', async () => {
    window.history.replaceState(null, '', runHref(NOTES, 'bugfix-stage-models'));
    render(<App connectTo={() => Promise.resolve(fixtureServer())} />);
    const words = await within(await header()).findByLabelText('Model and effort: mixed');
    expect(words.tagName).toBe('SPAN');
    expect(words.getAttribute('title')).toContain('fix: Latest Opus · high');
  });

  it('a ready run: "from agent files"; a click opens Start with its general model picker focused', async () => {
    window.history.replaceState(null, '', '/?run=bugfix-tkt-1288');
    render(<App connectTo={() => Promise.resolve(fixtureServer())} />);
    const panel = within(await screen.findByRole('complementary', { name: 'Start bugfix' }));
    fireEvent.click(within(await header()).getByRole('button', { name: 'Model and effort: from agent files' }));
    await waitFor(() => expect(document.activeElement).toBe(panel.getByRole('combobox', { name: 'Model' })));
  });
});
