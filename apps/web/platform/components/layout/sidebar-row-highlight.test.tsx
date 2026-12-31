import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SidebarProvider } from '@weldsuite/ui/components/sidebar';
import { SidebarRowButton, useSidebarRowSettling } from './sidebar-row-highlight';

let pathname = '/weldcrm/companies';
vi.mock('@/lib/router', () => ({ usePathname: () => pathname }));

/** jsdom has no pointer events. */
class TestPointerEvent extends MouseEvent {
  readonly pointerType: string;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerType = init.pointerType ?? '';
  }
}

const ROWS = ['companies', 'people', 'analytics'];
const opened = vi.fn();

function Settling() {
  useSidebarRowSettling();
  return null;
}

/** A menu whose pages open unless `blocked` (unsaved changes). */
function Menu({ blocked = false }: Readonly<{ blocked?: boolean }>) {
  const [open, setOpen] = useState('companies');
  return (
    <SidebarProvider>
      <Settling />
      {ROWS.map((row) => (
        <div key={row}>
          <SidebarRowButton
            row={row}
            isActive={open === row}
            onOpen={() => {
              opened(row);
              if (blocked) return;
              pathname = `/weldcrm/${row}`;
              setOpen(row);
            }}
          >
            <span>{row}</span>
          </SidebarRowButton>
        </div>
      ))}
    </SidebarProvider>
  );
}

const button = (row: string) => screen.getByRole('button', { name: row });
const lit = () => ROWS.filter((row) => button(row).dataset.active === 'true');
const press = (row: string, init = {}) => fireEvent.pointerDown(button(row), { button: 0, pointerType: 'mouse', ...init });
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  pathname = '/weldcrm/companies';
  opened.mockReset();
  vi.stubGlobal('PointerEvent', TestPointerEvent);
  vi.useFakeTimers();
});

afterEach(async () => {
  await wait(1000);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('sidebar row highlight', () => {
  it('leaves on the press, before the page opens', async () => {
    render(<Menu />);
    press('people');
    expect(lit()).toEqual(['people']);
    expect(opened).not.toHaveBeenCalled();

    fireEvent.pointerUp(button('people'));
    fireEvent.click(button('people'));
    expect(opened).toHaveBeenCalledTimes(1);
    await wait(1000);
    expect(lit()).toEqual(['people']);
  });

  it('goes back when the press ends somewhere else', async () => {
    render(<Menu />);
    press('people');
    expect(lit()).toEqual(['people']);
    fireEvent.pointerUp(document.body);
    await wait(1);
    expect(lit()).toEqual(['companies']);
  });

  it('goes back when the row is dragged', () => {
    render(<Menu />);
    press('people', { clientX: 10, clientY: 10 });
    expect(lit()).toEqual(['people']);
    fireEvent.pointerMove(window, { clientX: 10, clientY: 20 });
    expect(lit()).toEqual(['companies']);
  });

  it('goes back when the page does not open', async () => {
    render(<Menu blocked />);
    press('people');
    fireEvent.click(button('people'));
    expect(lit()).toEqual(['people']);
    await wait(300);
    expect(lit()).toEqual(['companies']);
  });

  it('stays put for a new tab, another mouse button and a finger that may scroll', () => {
    render(<Menu />);
    press('people', { metaKey: true });
    press('people', { button: 2 });
    press('people', { pointerType: 'touch' });
    expect(lit()).toEqual(['companies']);
  });

  it('leaves first and then opens the page once, from the keyboard', async () => {
    render(<Menu />);
    fireEvent.click(button('analytics'));
    expect(lit()).toEqual(['analytics']);
    expect(opened).not.toHaveBeenCalled();
    await wait(50);
    expect(opened).toHaveBeenCalledTimes(1);
    expect(opened).toHaveBeenCalledWith('analytics');
    await wait(1000);
    expect(lit()).toEqual(['analytics']);
  });
});
