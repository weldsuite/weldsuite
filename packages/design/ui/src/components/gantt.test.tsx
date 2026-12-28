import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GanttFeatureItem, GanttProvider, type GanttFeature } from './gantt';

// Month view: a column is 150px, so a day in January is 150 / 31 px.
const JANUARY_DAY = 150 / 31;
const year = new Date().getFullYear();

const task: GanttFeature = {
  id: 't1',
  name: 'C3 page',
  startAt: new Date(year, 0, 17),
  endAt: new Date(year, 0, 20),
  status: { id: 's', name: 'To do', color: '#ccc' },
};

/** jsdom has no layout: the row starts where the chart, scrolled by `scrollLeft`, puts it. */
let scrollLeft = 0;

function setup() {
  const onMove = vi.fn();
  const { container } = render(
    <GanttProvider range="monthly" zoom={100}>
      <GanttFeatureItem {...task} onMove={onMove} />
    </GanttProvider>,
  );
  const scroller = container.querySelector('.gantt') as HTMLElement;
  scroller.scrollBy = vi.fn() as never;
  return { onMove, scroller };
}

const hold = (target: Element, x: number) => {
  fireEvent.mouseDown(target, { clientX: x, clientY: 10, button: 0 });
  fireEvent.mouseMove(document, { clientX: x + 11, clientY: 10 });
};
const moveTo = (x: number) => fireEvent.mouseMove(document, { clientX: x, clientY: 10 });
const release = (x: number) => fireEvent.mouseUp(document, { clientX: x, clientY: 10 });

describe('dragging a Gantt bar', () => {
  beforeEach(() => {
    scrollLeft = 0;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      () => new DOMRect(200 - scrollLeft, 0, 100, 36),
    );
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('saves the day the bar was dropped on', () => {
    const { onMove } = setup();
    hold(screen.getByText('C3 page'), 500);
    moveTo(500 + 7 * JANUARY_DAY);
    release(500 + 7 * JANUARY_DAY);
    expect(onMove).toHaveBeenCalledExactlyOnceWith('t1', new Date(year, 0, 24), new Date(year, 0, 27));
  });

  it('counts the chart scrolling under the pointer once, and shows the date it saves', () => {
    const { onMove, scroller } = setup();
    hold(screen.getByText('C3 page'), 500);
    moveTo(500 + 3 * JANUARY_DAY);
    scrollLeft = 4 * JANUARY_DAY;
    act(() => void scroller.dispatchEvent(new Event('scroll')));
    expect(screen.queryByText(`Jan 24, ${year}`)).not.toBeNull();
    release(500 + 3 * JANUARY_DAY);
    expect(onMove).toHaveBeenCalledExactlyOnceWith('t1', new Date(year, 0, 24), new Date(year, 0, 27));
  });

  it('changes only the edge that is stretched', () => {
    const { onMove } = setup();
    const handles = document.querySelectorAll('[class*="cursor-col-resize"]');
    hold(handles[1], 520);
    moveTo(520 + 5 * JANUARY_DAY);
    release(520 + 5 * JANUARY_DAY);
    expect(onMove).toHaveBeenCalledExactlyOnceWith('t1', task.startAt, new Date(year, 0, 25));
  });

  it('puts the bar back and saves nothing on Escape', () => {
    const { onMove } = setup();
    hold(screen.getByText('C3 page'), 500);
    moveTo(560);
    expect(screen.queryByText(`Jan 17, ${year}`)).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' });
    expect(screen.queryByText(`Jan 17, ${year}`)).not.toBeNull();
    release(560);
    expect(onMove).not.toHaveBeenCalled();
  });
});
