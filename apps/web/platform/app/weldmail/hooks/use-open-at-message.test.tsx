import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useRef, type ReactNode } from 'react';
import { useOpenAtMessage } from './use-open-at-message';

/**
 * jsdom has no layout, so the pane's scroll position and where the clicked
 * message sits in it are kept here: the message is `offset` px down the
 * thread, the pane's top is at 40px, and the message moves up as it scrolls.
 */
const layout = { offset: 0, scrollTop: 0 };
const PANE_TOP = 40;

function Pane({ messageId, children }: Readonly<{ messageId: string; children: ReactNode }>) {
  const ref = useRef<HTMLDivElement>(null);
  useOpenAtMessage(ref, messageId);
  return (
    <div ref={ref} data-testid="pane">
      {children}
    </div>
  );
}

const thread = (ids: string[]) => ids.map((id) => <div key={id} data-thread-message={id} />);

describe('useOpenAtMessage', () => {
  beforeEach(() => {
    layout.offset = 0;
    layout.scrollTop = 0;
    Object.defineProperty(HTMLElement.prototype, 'scrollTop', {
      configurable: true,
      get: () => layout.scrollTop,
      set: (value: number) => {
        layout.scrollTop = value;
      },
    });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const top = this.dataset.testid === 'pane' ? PANE_TOP : PANE_TOP + layout.offset - layout.scrollTop;
      return { top, bottom: top, left: 0, right: 0, width: 0, height: 0, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete (HTMLElement.prototype as { scrollTop?: number }).scrollTop;
  });

  it('opens the conversation with the clicked message at the top of the pane', () => {
    layout.offset = 200;
    render(<Pane messageId="m2">{thread(['m1', 'm2', 'm3'])}</Pane>);
    expect(layout.scrollTop).toBe(200);
  });

  it('keeps the message there while earlier messages load above it', async () => {
    layout.offset = 200;
    const { rerender } = render(<Pane messageId="m2">{thread(['m1', 'm2'])}</Pane>);
    layout.offset = 500;
    rerender(<Pane messageId="m2">{thread(['m0', 'm1', 'm2'])}</Pane>);
    await waitFor(() => expect(layout.scrollTop).toBe(500));
  });

  it('lets go once the reader scrolls', async () => {
    layout.offset = 200;
    const { rerender } = render(<Pane messageId="m2">{thread(['m1', 'm2'])}</Pane>);
    fireEvent.wheel(screen.getByTestId('pane'));
    layout.offset = 500;
    rerender(<Pane messageId="m2">{thread(['m0', 'm1', 'm2'])}</Pane>);
    // The mutation observer reports in a microtask; give it one before checking nothing moved.
    await act(async () => {
      await Promise.resolve();
    });
    expect(layout.scrollTop).toBe(200);
  });
});
