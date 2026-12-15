import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { useRovingToolbar } from './use-roving-toolbar';

afterEach(cleanup);

function Toolbar({ dir, withExtra = false }: Readonly<{ dir?: 'rtl'; withExtra?: boolean }>) {
  const ref = useRovingToolbar<HTMLDivElement>();
  return (
    <div ref={ref} role="toolbar" aria-label="Formatting" style={dir ? { direction: dir } : undefined}>
      <button type="button">Bold</button>
      <button type="button">Italic</button>
      <button type="button" disabled>
        Off
      </button>
      <button type="button">Link</button>
      {withExtra && <button type="button">Extra</button>}
    </div>
  );
}

function ToggledToolbar() {
  const [extra, setExtra] = useState(false);
  return (
    <>
      <Toolbar withExtra={extra} />
      <button type="button" onClick={() => setExtra(true)}>
        Add
      </button>
    </>
  );
}

const button = (name: string) => screen.getByRole('button', { name });
const tabStops = () =>
  screen
    .getAllByRole('button')
    .filter((item) => item.closest('[role="toolbar"]') && !item.hasAttribute('disabled') && item.tabIndex === 0)
    .map((item) => item.textContent);

describe('useRovingToolbar', () => {
  it('makes the first enabled button the one tab stop', () => {
    render(<Toolbar />);
    expect(tabStops()).toEqual(['Bold']);
    expect(button('Italic').tabIndex).toBe(-1);
    expect(button('Link').tabIndex).toBe(-1);
  });

  it('moves the tab stop to the button that gets focus', () => {
    render(<Toolbar />);
    act(() => button('Link').focus());
    expect(tabStops()).toEqual(['Link']);
  });

  it('moves focus with the arrow keys, wrapping at both ends, and skips disabled buttons', () => {
    render(<Toolbar />);
    act(() => button('Bold').focus());

    fireEvent.keyDown(button('Bold'), { key: 'ArrowRight' });
    expect(document.activeElement).toBe(button('Italic'));
    fireEvent.keyDown(button('Italic'), { key: 'ArrowRight' });
    expect(document.activeElement).toBe(button('Link'));
    fireEvent.keyDown(button('Link'), { key: 'ArrowRight' });
    expect(document.activeElement).toBe(button('Bold'));
    fireEvent.keyDown(button('Bold'), { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(button('Link'));
    expect(tabStops()).toEqual(['Link']);
  });

  it('goes to the first and last button with Home and End', () => {
    render(<Toolbar />);
    act(() => button('Italic').focus());

    fireEvent.keyDown(button('Italic'), { key: 'End' });
    expect(document.activeElement).toBe(button('Link'));
    fireEvent.keyDown(button('Link'), { key: 'Home' });
    expect(document.activeElement).toBe(button('Bold'));
  });

  it('reverses the arrow keys right to left', () => {
    render(<Toolbar dir="rtl" />);
    act(() => button('Bold').focus());

    fireEvent.keyDown(button('Bold'), { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(button('Italic'));
    fireEvent.keyDown(button('Italic'), { key: 'ArrowRight' });
    expect(document.activeElement).toBe(button('Bold'));
  });

  it('leaves other keys alone', () => {
    render(<Toolbar />);
    act(() => button('Bold').focus());

    const event = new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true });
    button('Bold').dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(button('Bold'));
  });

  it('ignores keys while focus is outside its buttons', () => {
    render(<Toolbar />);
    const bar = screen.getByRole('toolbar');
    act(() => {
      bar.tabIndex = -1;
      bar.focus();
    });

    fireEvent.keyDown(bar, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(bar);
  });

  it('keeps the tab stop when a button is added later', async () => {
    render(<ToggledToolbar />);
    act(() => button('Italic').focus());
    fireEvent.click(button('Add'));

    expect(await screen.findByRole('button', { name: 'Extra' })).toBeTruthy();
    await act(() => Promise.resolve());
    expect(tabStops()).toEqual(['Italic']);
    expect(button('Extra').tabIndex).toBe(-1);
  });

  it('stops listening when unmounted', () => {
    const { unmount } = render(<Toolbar />);
    const bold = button('Bold');
    const bar = screen.getByRole('toolbar');
    unmount();
    document.body.appendChild(bar);
    bold.focus();

    fireEvent.keyDown(bold, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(bold);
    bar.remove();
  });
});
