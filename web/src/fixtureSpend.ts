// E74 on the recorded server (api.md §43.8): one recorded answer per `range`, from web/fixtures/spend/<range>.json.
import { SPEND_RANGES, type Spend, type SpendRange } from './contract';
import { Refused } from './data';

/** E74's 400 (api.md §43.6), in the server's words. */
export const BAD_RANGE = 'range: one of week, today, 30d, all.';

/** E74 over the recorded answers; `answer(range)` reads one. A range the server does not know is its 400. */
export function fixtureSpend(answer: (range: SpendRange) => Spend): (range: string) => Promise<Spend> {
  return (range) =>
    Promise.resolve().then(() => {
      const known = SPEND_RANGES.find((r) => r === range);
      if (known === undefined) throw new Refused(400, BAD_RANGE);
      return answer(known);
    });
}
