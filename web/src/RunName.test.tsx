// A run's name (polish 2026-11-28): runs of one task share their tail, so a long name is cut from its end, not its middle.
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { RunName } from './RunName';

describe('RunName', () => {
  it('two runs of one task keep their different starts: the name is one text, dateless, the full id as tooltip', () => {
    const { container } = render(
      <>
        <RunName id="2026-11-27-solo-add-the-discount-field" className="runId" />
        <RunName id="2026-11-27-solo-wire-the-discount-into" className="runId" />
      </>,
    );
    const [a, b] = [...container.children];
    expect([a.textContent, b.textContent]).toEqual(['solo-add-the-discount-field', 'solo-wire-the-discount-into']);
    expect([a.children.length, b.children.length]).toEqual([0, 0]);
    expect(a.getAttribute('title')).toBe('2026-11-27-solo-add-the-discount-field');
  });

  it('strong in the header', () => {
    const { container } = render(<RunName id="bugfix-tkt-1234" strong />);
    expect(container.querySelector('strong')?.textContent).toBe('bugfix-tkt-1234');
  });
});
