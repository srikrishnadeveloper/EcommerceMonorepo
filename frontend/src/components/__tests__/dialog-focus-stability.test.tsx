// @vitest-environment jsdom
import React, { useState } from 'react';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DialogPanel } from '../DialogPanel';

// Regression pin for the focus-theft defect: callers pass inline onClose
// closures with a new identity every render. The autofocus effect must not
// re-fire on re-renders — before the fix, every keystroke yanked focus back
// to the first focusable element, making consumer modals untypeable.
describe('DialogPanel focus stability', () => {
  afterEach(cleanup);

  it('keeps focus in the input while typing across parent re-renders', async () => {
    vi.useFakeTimers();
    const Harness = () => {
      const [value, setValue] = useState('');
      return (
        <DialogPanel onClose={() => {}} label="test dialog">
          <button type="button">close</button>
          <input
            aria-label="field"
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        </DialogPanel>
      );
    };
    render(<Harness />);
    await act(async () => {
      vi.runAllTimers();
    });

    const input = screen.getByLabelText('field') as HTMLInputElement;
    input.focus();
    expect(document.activeElement).toBe(input);

    // Simulate a typing burst: each keystroke is a state update + re-render
    // with a NEW onClose identity. Focus must stay in the input throughout.
    for (const ch of '123 Gandhi Street') {
      fireEvent.change(input, { target: { value: input.value + ch } });
      await act(async () => {
        vi.runAllTimers();
      });
      expect(document.activeElement).toBe(input);
    }
    expect(input.value).toBe('123 Gandhi Street');
    vi.useRealTimers();
  });

  it('escape still invokes the latest onClose', async () => {
    vi.useFakeTimers();
    const closes: string[] = [];
    const Harness = () => {
      const [n, setN] = useState(0);
      return (
        <div>
          <button type="button" onClick={() => setN(n + 1)}>rerender</button>
          <DialogPanel onClose={() => closes.push(`close-${n}`)} label="esc dialog">
            <input aria-label="esc-field" />
          </DialogPanel>
        </div>
      );
    };
    render(<Harness />);
    await act(async () => {
      vi.runAllTimers();
    });
    // re-render so the effect's closure would be stale without the ref
    fireEvent.click(screen.getByText('rerender'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(closes).toEqual(['close-1']);
    vi.useRealTimers();
  });
});
