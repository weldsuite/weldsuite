import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';

const get = vi.hoisted(() => vi.fn());
const patch = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: async () => ({ get, patch }) }) }));
vi.mock('@/lib/edition', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/edition')>()),
  isModuleOffered: () => true,
}));

import {
  onOwnDays,
  useCalendarEventsRange,
  useRescheduleCalendarEvent,
  useSearchCalendarEvents,
  useUpcomingCalendarEvents,
} from './use-calendar-queries';

/** An all-day event on 7 October as Google stores it: UTC midnights. */
const holiday = {
  id: 'evt_1',
  title: 'Holiday',
  allDay: true,
  timezone: null,
  startTime: '2026-10-07T00:00:00.000Z',
  endTime: '2026-10-08T00:00:00.000Z',
};
const ownStart = new Date(2026, 9, 7).toISOString();

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  vi.clearAllMocks();
  get.mockResolvedValue({ data: [holiday] });
  patch.mockResolvedValue({ data: {} });
});

describe('all-day events are loaded on the day of the reader (TASK-1023)', () => {
  it.each([
    ['the visible range', () => useCalendarEventsRange('2026-10-01', '2026-10-31', 'cal_1')],
    ['the search', () => useSearchCalendarEvents('holiday', 'cal_1')],
    ['what is coming up', () => useUpcomingCalendarEvents({ days: 7 })],
  ])('in %s', async (_name, hook) => {
    const { result } = renderHook(hook, { wrapper: setup() });
    await waitFor(() => expect(result.current.data?.data[0].startTime).toBe(ownStart));
  });

  it('leaves an answer without events as it is', () => {
    const empty = { data: undefined } as unknown as Parameters<typeof onOwnDays>[0];
    expect(onOwnDays(empty)).toBe(empty);
  });
});

describe('useRescheduleCalendarEvent', () => {
  it("saves a moved all-day event in the event's own zone", async () => {
    const { result } = renderHook(
      () => ({ range: useCalendarEventsRange('2026-10-01', '2026-10-31'), move: useRescheduleCalendarEvent() }),
      { wrapper: setup() },
    );
    await waitFor(() => expect(result.current.range.data).toBeDefined());
    await result.current.move.mutateAsync({
      id: 'evt_1',
      startTime: new Date(2026, 9, 9).toISOString(),
      endTime: new Date(2026, 9, 10).toISOString(),
      manual: true,
      notifyAttendees: false,
    });
    expect(patch).toHaveBeenCalledWith('/calendar-events/evt_1/reschedule', {
      startTime: '2026-10-09T00:00:00.000Z',
      endTime: '2026-10-10T00:00:00.000Z',
      manual: true,
      notifyAttendees: false,
    });
  });
});
