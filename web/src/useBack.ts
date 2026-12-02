import { createContext, useContext, useEffect, useRef, useState } from 'react';

/** How many times Tako came back after it was stopped (api.md §37.5); App provides it. */
export const BackContext = createContext(0);

/** For a read that failed only because Tako was stopped (`failed`): a number that changes when Tako is back, to put in
 *  the read's effect dependencies so it is read again. Reads that did not fail are left alone. */
export function useAgain(failed: boolean): number {
  const back = useContext(BackContext);
  const [again, setAgain] = useState(0);
  const failedNow = useRef(failed);
  failedNow.current = failed;
  const seen = useRef(back);
  useEffect(() => {
    if (back === seen.current) return;
    seen.current = back;
    if (failedNow.current) setAgain((n) => n + 1);
  }, [back]);
  return again;
}
