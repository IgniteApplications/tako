// E74 on the recorded server (api.md §43.8): one recorded answer per `range`, from web/fixtures/spend/<range>.json.
import { SPEND_RANGES, type ClaudeUsage, type Spend, type SpendRange } from './contract';
import { Refused } from './data';

/** E74's 400 (api.md §43.6), in the server's words. */
export const BAD_RANGE = 'range: one of week, today, 30d, all.';

/** E74 over the recorded answers; `answer(range)` reads one. A range the server does not know is its 400. `accounts`
 *  (api.md §45.6): with `account`, the recorded runs spent nothing on another account than `default`, so its answer
 *  has no project and its own week reading; an unknown account is the 400. */
export function fixtureSpend(
  answer: (range: SpendRange) => Spend,
  accounts: { known: (id: string) => boolean; usage: (id: string) => ClaudeUsage | null } = { known: (id) => id === 'default', usage: () => null },
): (range: string, account?: string) => Promise<Spend> {
  return (range, account) =>
    Promise.resolve().then(() => {
      const known = SPEND_RANGES.find((r) => r === range);
      if (known === undefined) throw new Refused(400, BAD_RANGE);
      if (account !== undefined && !accounts.known(account)) throw new Refused(400, `There is no account "${account}".`);
      const recorded = answer(known);
      if (account === undefined || account === 'default') return recorded;
      const week = accounts.usage(account)?.sevenDay ?? null;
      const window = known === 'week' && week !== null ? { used: week.used, seenAt: accounts.usage(account)?.seenAt ?? null } : null;
      return {
        ...recorded, account, projects: [], gaps: { imported: 0, unsplit: 0 },
        tako: { cost: 0, share: recorded.factor.perDollarWeek === null ? null : 0 },
        window, outside: window === null ? null : { share: window.used, why: null },
      };
    });
}
