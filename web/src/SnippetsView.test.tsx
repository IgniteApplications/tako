// "Tako is stopped." is the page's one line (api.md §37.5): the Snippets view and its form never repeat it.
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { fixtureServer } from './fixtureSource';
import { FIRST_PROJECT } from './fixtures.test-util';
import { STOPPED } from './presence';
import { SnippetsView } from './SnippetsView';

describe('SnippetsView while Tako is stopped', () => {
  it('a failed E59 and a failed Save show no error in the panel; Save can be pressed again', async () => {
    const stopped = () => Promise.reject(new Error(STOPPED));
    const api = { ...fixtureServer().snippets, list: vi.fn(stopped), create: vi.fn(stopped) };
    const view = (newAsked: number) => <SnippetsView api={api} project={null} projectName={null} newAsked={newAsked} again={0} />;
    const { rerender } = render(view(0));
    await waitFor(() => expect(api.list).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByRole('alert')).toBeNull();

    rerender(view(1));
    const form = within(await screen.findByRole('form', { name: 'New snippet' }));
    fireEvent.change(form.getByRole('textbox', { name: 'Title' }), { target: { value: 'T' } });
    fireEvent.change(form.getByRole('textbox', { name: 'Text' }), { target: { value: 'x' } });
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(form.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(false));
    expect(api.create).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(STOPPED)).toBeNull();
  });
});

describe('SnippetsView: Edit', () => {
  it('saves on the project the snippet was opened in, though the active tab changed meanwhile', async () => {
    const real = fixtureServer().snippets;
    const api = { ...real, save: vi.fn(real.save) };
    const view = (project: string) => <SnippetsView api={api} project={project} projectName={project} newAsked={0} again={0} />;
    const { rerender } = render(view(FIRST_PROJECT));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit We have 3 repos' }));
    const form = within(await screen.findByRole('form', { name: 'Edit We have 3 repos' }));
    rerender(view('-Users-you-dev-other'));
    fireEvent.change(form.getByRole('textbox', { name: 'Text' }), { target: { value: 'Four repos now.' } });
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.save).toHaveBeenCalledTimes(1));
    expect(api.save.mock.calls[0][3]).toBe(FIRST_PROJECT);
  });
});
