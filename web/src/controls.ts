// Pause, resume and stop (api.md E6 to E8): which of them a run allows now. Pure; no React.
import type { RunCommand, RunStatus } from './contract';

/** api.md E6 to E8: the run states each command is allowed in. */
const ALLOWED: Record<RunCommand, readonly RunStatus[]> = {
  pause: ['running', 'waiting'],
  resume: ['paused'],
  stop: ['running', 'waiting', 'paused'],
};

/** The commands the run header offers for a run in `status`, in header order. */
export function runCommands(status: RunStatus): RunCommand[] {
  return (['pause', 'resume', 'stop'] as const).filter((c) => ALLOWED[c].includes(status));
}

/** The server's refusal when a command does not fit the run's state (Runner.rakumod, 409). */
export function commandRefusal(command: RunCommand, status: RunStatus): string | null {
  return ALLOWED[command].includes(status) ? null : `Run is ${status}; ${command} needs a run that is ${ALLOWED[command].join(' or ')}.`;
}

/** The event each command writes. */
export const COMMAND_EVENT = { pause: 'run-paused', resume: 'run-resumed', stop: 'run-stopped' } as const satisfies Record<RunCommand, string>;
