import { describe, expect, it } from 'vitest';
import { commandRefusal, runCommands } from './controls';

describe('run commands', () => {
  it('offers Pause and Stop while running or waiting, Resume and Stop while paused, nothing otherwise', () => {
    expect(runCommands('running')).toEqual(['pause', 'stop']);
    expect(runCommands('waiting')).toEqual(['pause', 'stop']);
    expect(runCommands('paused')).toEqual(['resume', 'stop']);
    for (const s of ['ready', 'finished', 'stopped'] as const) expect(runCommands(s)).toEqual([]);
  });

  it('refuses in the server words when the state does not allow the command', () => {
    expect(commandRefusal('pause', 'paused')).toBe('Run is paused; pause needs a run that is running or waiting.');
    expect(commandRefusal('stop', 'paused')).toBeNull();
  });
});
