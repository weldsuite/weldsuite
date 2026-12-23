import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { formatFullTime, MessageBubble, MessageRowFrame, rowLayout, shortTime } from './message-bubble';

/** Gives text a layout: `lines` lines of 24px, the last one `lastWidth` wide, in a column `column` wide. */
function layOut({ lines, lastWidth, column }: { lines: number; lastWidth: number; column: number }) {
  const rect = (x: number, y: number, w: number, h: number) => ({ x, y, left: x, top: y, right: x + w, bottom: y + h, width: w, height: h, toJSON: () => ({}) }) as DOMRect;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return this.hasAttribute('title') ? rect(0, 0, 40, 13) : rect(0, 0, 200, lines * 24);
  });
  Range.prototype.getClientRects = () => Array.from({ length: lines }, (_, i) => rect(0, i * 24, i === lines - 1 ? lastWidth : 200, 24)) as unknown as DOMRectList;
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => column });
}

afterEach(() => {
  vi.restoreAllMocks();
  delete (Range.prototype as Partial<Range>).getClientRects;
  delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
});

const bubble = (props: Partial<Parameters<typeof MessageBubble>[0]> = {}) =>
  render(
    <MessageBubble mine={false} time="11:12 AM" fullTime="1 January 2026, 11:12" content="text" testId="text" {...props}>
      some text
    </MessageBubble>,
  );

describe('the time of a message', () => {
  it('goes after the last line when there is room', () => {
    layOut({ lines: 2, lastWidth: 80, column: 300 });
    bubble();
    // The last line, the time and 9px between them.
    expect(screen.getByTestId('text').style.minWidth).toBe('129px');
    expect(screen.getByText('11:12 AM').parentElement!.className).toContain('absolute');
  });

  it('goes under the text when the last line is full, or the only one', () => {
    layOut({ lines: 2, lastWidth: 250, column: 300 });
    bubble();
    expect(screen.getByTestId('text').style.minWidth).toBe('');
    layOut({ lines: 1, lastWidth: 40, column: 300 });
    bubble({ testId: 'one', mine: true });
    expect(screen.getByTestId('one').style.minWidth).toBe('');
  });

  it('is left out when there is none', () => {
    bubble({ time: '', continuesRun: true });
    expect(screen.queryByTitle(/2026/)).not.toBeInTheDocument();
  });

  it('is written in the reader\'s language, and empty for what is not a date', () => {
    expect(shortTime('2026-01-01T11:12:00')).toMatch(/11:12/);
    expect(formatFullTime('2026-01-01T11:12:00')).toMatch(/2026/);
    expect([shortTime(), shortTime('x'), formatFullTime(), formatFullTime('x')]).toEqual(['', '', '', '']);
  });
});

describe('a message\'s row', () => {
  const row = (props: Partial<Parameters<typeof MessageRowFrame>[0]>) =>
    render(<MessageRowFrame layout="mine" avatar={<i data-testid="avatar" />} first={<b>first</b>} rest={<u>rest</u>} {...props} />);

  it('is yours on the right, theirs beside their avatar, and at the edge in a chat of two', () => {
    expect([rowLayout(true, true), rowLayout(false, true), rowLayout(false, false)]).toEqual(['mine', 'theirs', 'theirsBare']);
    const { container, unmount } = row({});
    expect(container.firstElementChild!.className).toContain('items-end');
    expect(screen.queryByTestId('avatar')).not.toBeInTheDocument();
    unmount();
    row({ layout: 'theirs' }).unmount();
    const bare = row({ layout: 'theirsBare', rest: undefined });
    expect(bare.container.firstElementChild!.className).toContain('items-start');
    expect(screen.queryByText('rest')).not.toBeInTheDocument();
  });

  it('has your avatar too in a comment card', () => {
    row({ avatarBesideMine: true });
    expect(screen.getByTestId('avatar')).toBeInTheDocument();
    expect(screen.getByText('rest')).toBeInTheDocument();
  });

  it('has its menu beside the bubble, away from its author', () => {
    bubble({ mine: true, header: 'You', aside: <button type="button">menu</button> });
    expect(screen.getByRole('button', { name: 'menu' }).parentElement!.className).toContain('right-full');
    bubble({ aside: <button type="button">their menu</button> });
    expect(screen.getByRole('button', { name: 'their menu' }).parentElement!.className).toContain('left-full');
  });
});
