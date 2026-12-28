import type React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { CalendarEvent } from '@/hooks/queries/use-calendar-queries';
import { useEventResize, type ResizeEdge } from './use-event-resize';

const HOUR = 48;
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute);

/** Drags `edge` of an event by `hours` and returns the times it is saved with. */
function stretch(start: Date, end: Date | null, edge: ResizeEdge, hours: number) {
  const onResize = vi.fn();
  const event = { id: 'e1', startTime: start.toISOString(), endTime: end?.toISOString() } as CalendarEvent;
  const { result } = renderHook(() => useEventResize({ hourHeight: HOUR, onResize }));
  const pointer = (type: string, y: number) => act(() => void window.dispatchEvent(new MouseEvent(type, { clientY: y })));
  act(() => {
    result.current.handleResizeStart(event, edge, {
      preventDefault: () => {},
      stopPropagation: () => {},
      clientY: 500,
    } as unknown as React.MouseEvent);
  });
  // The first move only crosses the threshold, the second runs the resize.
  pointer('mousemove', 500 + Math.sign(hours) * 4);
  pointer('mousemove', 500 + hours * HOUR);
  const preview = result.current.resizeState;
  pointer('mouseup', 500 + hours * HOUR);
  const saved = onResize.mock.calls.map(([, newStart, newEnd]) => [newStart, newEnd]);
  return { saved, preview };
}

describe('useEventResize', () => {
  it('keeps the end after midnight when the start is dragged', () => {
    const { saved, preview } = stretch(at(28, 22), at(29, 2), 'top', -0.5);
    expect(saved).toEqual([[at(28, 21, 30), at(29, 2)]]);
    // The preview says the same times and runs to the bottom of the day.
    expect(preview).toMatchObject({ start: at(28, 21, 30), end: at(29, 2), topPx: 21.5 * HOUR, heightPx: 2.5 * HOUR });
  });

  it('keeps an end at midnight', () => {
    expect(stretch(at(28, 22), at(29, 0), 'top', -1).saved).toEqual([[at(28, 21), at(29, 0)]]);
  });

  it('stretches the bottom of an event that ends at midnight from there', () => {
    expect(stretch(at(28, 22), at(29, 0), 'bottom', -1).saved).toEqual([[at(28, 22), at(28, 23)]]);
  });

  it('leaves the other edge alone when it is not on a quarter', () => {
    expect(stretch(at(28, 9, 10), at(28, 10, 5), 'bottom', 1).saved).toEqual([[at(28, 9, 10), at(28, 11)]]);
  });

  it('changes a daytime event as before', () => {
    expect(stretch(at(28, 9), at(28, 10), 'top', -1).saved).toEqual([[at(28, 8), at(28, 10)]]);
    expect(stretch(at(28, 9), null, 'bottom', 1).saved).toEqual([[at(28, 9), at(28, 11)]]);
  });
});
