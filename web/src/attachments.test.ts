import { describe, expect, it } from 'vitest';
import { MAX_FILES, refusal } from './attachments';

const MB = 1024 * 1024;
const file = (name: string, size: number, type: string) => ({ name, size, type });

describe('attachment limits (api.md §10.2), checked before sending', () => {
  it('images up to 5 MB, PDFs and other files up to 10 MB', () => {
    expect(refusal(file('shot.png', 5 * MB, 'image/png'), [])).toBeNull();
    expect(refusal(file('shot.png', 6 * MB, 'image/png'), [])).toBe('shot.png is 6.0 MB. An image can be at most 5.0 MB.');
    expect(refusal(file('spec.pdf', 9 * MB, 'application/pdf'), [])).toBeNull();
    expect(refusal(file('dump.log', 11 * MB, 'text/plain'), [])).toBe('dump.log is 11.0 MB. A file can be at most 10.0 MB.');
  });

  it('at most 10 files a message, and the body stays under 32 MB', () => {
    const ten = Array.from({ length: MAX_FILES }, (_, i) => file(`${i}.png`, 1000, 'image/png'));
    expect(refusal(file('11.png', 1000, 'image/png'), ten)).toMatch(/^At most 10 files/);
    const big = [file('a.pdf', 9 * MB, 'application/pdf'), file('b.pdf', 9 * MB, 'application/pdf')];
    expect(refusal(file('c.pdf', 9 * MB, 'application/pdf'), big)).toMatch(/over 32 MB/);
  });
});
