import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { format } from 'date-fns';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() }));

vi.mock('@/lib/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth')>()),
  useAuth: () => ({ orgId: 'org_123', userId: 'u1' }),
  useUser: () => ({ user: { primaryEmailAddress: { emailAddress: 'me@example.com' } } }),
}));
vi.mock('@/contexts/workspace-context', () => ({ useWorkspaceId: () => 'org_123' }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: async () => api }) }));
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useNavigate: () => vi.fn(),
}));
vi.mock('@/lib/router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/router')>()),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/hooks/use-create-intent', () => ({ useCreateIntent: () => undefined }));
vi.mock('@/contexts/task-dates-context', () => ({ useTaskDates: () => ({ version: 0 }) }));
vi.mock('@/components/object-panel', () => ({
  useObjectPanel: () => ({ open: vi.fn(), closeAll: vi.fn() }),
  useObjectPanelNavigationSource: () => undefined,
}));
vi.mock('@/hooks/use-crm-tasks', () => ({ useCreateTask: () => ({ mutateAsync: vi.fn(), isPending: false }) }));
vi.mock('@/hooks/queries/use-settings-queries', () => ({
  useWorkspaceMembers: () => ({ data: { data: [] } }),
  useWorkingHours: () => ({ data: undefined }),
  useUserPreferences: () => ({ data: undefined }),
}));
vi.mock('@/components/objects/person/use-person-data', () => ({ usePeople: () => ({ data: { data: [] }, people: [] }) }));
vi.mock('./location-autocomplete', () => ({ LocationAutocomplete: () => <input aria-label="Location search" /> }));

import { CalendarView } from './calendar-view';

/** Noon, so a change of the clocks nearby cannot move the day. */
const NOW = new Date(2026, 9, 7, 12, 0);

const event = {
  id: 'evt_1',
  title: 'Supplier visit',
  type: 'event',
  status: 'confirmed',
  calendarId: 'cal_1',
  startTime: new Date(2026, 9, 7, 9, 0).toISOString(),
  endTime: new Date(2026, 9, 7, 10, 0).toISOString(),
  allDay: false,
};

let events: () => Promise<unknown>;

function renderView(view: string) {
  localStorage.setItem('weldcalendar:view', view);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}><CalendarView /></QueryClientProvider>);
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  events = async () => ({ data: [event] });
  api.get.mockImplementation(async (url: string) => {
    if (url.startsWith('/calendar-events/range')) return events();
    if (url.startsWith('/calendars')) return { data: [{ id: 'cal_1', name: 'Work', color: '#facc15', isOwn: true, isDefault: true }] };
    return { data: [] };
  });
  api.patch.mockResolvedValue({ data: {} });
  // jsdom lays nothing out: without a height the month cells have no room for a chip.
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 600 });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Reflect.deleteProperty(document, 'elementFromPoint');
  Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight');
});

describe('CalendarView, loading (TASK-1038)', () => {
  it('says that the events could not be loaded, and loads them on Retry', async () => {
    events = async () => { throw new Error('boom'); };
    renderView('month');
    const retry = await screen.findByRole('button', { name: /retry|try again/i });
    events = async () => ({ data: [event] });
    fireEvent.click(retry);
    expect(await screen.findByText('Supplier visit')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /retry|try again/i })).toBeNull();
  });
});

describe('CalendarView, dragging in the month', () => {
  /** The chip, the month cell of a day, and the page pointing at that cell. */
  async function setup() {
    const { container } = renderView('month');
    const chip = await screen.findByText('Supplier visit');
    const target = container.querySelector('[data-date="2026-10-09"]');
    if (!target) throw new Error('no cell for the 9th');
    document.elementFromPoint = () => target;
    return chip;
  }

  it('moves the event to the day it is dropped on', async () => {
    const chip = await setup();
    fireEvent.mouseDown(chip, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.mouseMove(window, { clientX: 40, clientY: 10 });
    fireEvent.mouseMove(window, { clientX: 80, clientY: 10 });
    fireEvent.mouseUp(window);
    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(1));
    expect(api.patch).toHaveBeenCalledWith('/calendar-events/evt_1/reschedule', expect.objectContaining({
      startTime: new Date(2026, 9, 9, 9, 0).toISOString(),
      endTime: new Date(2026, 9, 9, 10, 0).toISOString(),
    }));
  });

  it('leaves the event alone when the mouse only clicked or trembled', async () => {
    const chip = await setup();
    fireEvent.mouseDown(chip, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.mouseMove(window, { clientX: 12, clientY: 11 });
    fireEvent.mouseUp(window);
    // The press is over: moving on is not a drag.
    fireEvent.mouseMove(window, { clientX: 80, clientY: 10 });
    fireEvent.mouseUp(window);
    // Another button never starts one.
    fireEvent.mouseDown(chip, { button: 2, clientX: 10, clientY: 10 });
    fireEvent.mouseMove(window, { clientX: 80, clientY: 10 });
    fireEvent.mouseUp(window);
    expect(api.patch).not.toHaveBeenCalled();
  });
});

describe('CalendarView, the hour a time grid opens on', () => {
  const HOUR = 50;
  let heights: PropertyDescriptor | undefined;

  beforeEach(() => {
    heights = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight');
    Object.defineProperty(Element.prototype, 'scrollHeight', { configurable: true, get: () => 24 * HOUR });
  });
  afterEach(() => {
    if (heights) Object.defineProperty(Element.prototype, 'scrollHeight', heights);
  });

  const scrolledTo = (container: HTMLElement) =>
    [...container.querySelectorAll('*')].map((el) => el.scrollTop).filter((top) => top > 0);

  it.each(['week', 'day'])('opens the %s with today on the current time', async (view) => {
    const { container } = renderView(view);
    await screen.findByText('Supplier visit');
    // A third of the way down.
    expect(scrolledTo(container)).toContain(12 * HOUR - 200);
  });

  it('opens another day at the start of the working hours', async () => {
    Element.prototype.hasPointerCapture ??= () => false;
    const { container } = renderView('month');
    await screen.findByText('Supplier visit');
    act(() => {
      window.dispatchEvent(new CustomEvent('weldcalendar:navigate-to-date', { detail: { date: new Date(2026, 10, 18, 12).toISOString() } }));
    });
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    fireEvent.keyDown(await screen.findByRole('option', { name: 'Week' }), { key: 'Enter' });
    // Half an hour of room above 09:00.
    await waitFor(() => expect(scrolledTo(container)).toContain(8.5 * HOUR));
  });
});

describe('CalendarView, header and new event', () => {
  it('writes both years of a week across New Year', async () => {
    vi.setSystemTime(new Date(2026, 11, 30, 12));
    renderView('week');
    expect(await screen.findByText('Dec 2026 – Jan 2027')).toBeInTheDocument();
  });

  it('writes the year once for a week across two months', async () => {
    vi.setSystemTime(new Date(2026, 8, 30, 12));
    renderView('week');
    expect(await screen.findByText('Sep – Oct 2026')).toBeInTheDocument();
  });

  it('keeps the new-event card on screen, also when the window changes', async () => {
    renderView('month');
    await screen.findByText('Supplier visit');
    fireEvent.click(screen.getByRole('button', { name: /new event/i }));
    const title = await screen.findByPlaceholderText(/title/i);
    const card = title.closest<HTMLElement>('[style*="top"]');
    if (!card) throw new Error('no card');
    Object.defineProperty(card, 'offsetHeight', { configurable: true, value: 400 });
    window.innerHeight = 420;
    fireEvent(window, new Event('resize'));
    await waitFor(() => expect(Number.parseFloat(card.style.top)).toBeLessThanOrEqual(20));
  });
});

describe('CalendarView, the block of the event being made', () => {
  const HOUR = 48;
  const at = (day: number, hour: number, minute = 0) => new Date(2026, 9, day, hour, minute);
  let offsetHeight: PropertyDescriptor | undefined;

  beforeEach(() => {
    offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => HOUR });
  });
  afterEach(() => {
    if (offsetHeight) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeight);
  });

  const column = (container: HTMLElement, day: number) => {
    const col = container.querySelector<HTMLElement>(`[data-day-col="${format(at(day, 0), 'yyyy-MM-dd')}"]`);
    if (!col) throw new Error(`no column for the ${day}th`);
    return col;
  };
  /** The unsaved block in a column, if it has one. */
  const blockIn = (col: HTMLElement) => within(col).queryByText('(No title)')?.closest<HTMLElement>('[role="presentation"]') ?? null;
  const hoursOf = (block: HTMLElement) => [parseFloat(block.style.top) / HOUR, parseFloat(block.style.height) / HOUR];

  async function setup(view = 'week') {
    const { container } = renderView(view);
    await screen.findByText('Supplier visit');
    fireEvent.click(screen.getByRole('button', { name: /new event/i }));
    await screen.findByPlaceholderText(/title/i);
    const col = [...container.querySelectorAll<HTMLElement>('[data-day-col]')].find((el) => blockIn(el));
    const block = col && blockIn(col);
    if (!col || !block) throw new Error('no block');
    return { container, col, block };
  }

  it('moves to the day and time it is dragged to', async () => {
    const { container, block } = await setup();
    const [top, height] = hoursOf(block);
    const target = column(container, 9);
    document.elementFromPoint = () => target;
    fireEvent.mouseDown(block, { button: 0, clientX: 0, clientY: top * HOUR });
    fireEvent.mouseMove(window, { clientX: 1, clientY: top * HOUR });
    expect(blockIn(target)).toBeNull();
    fireEvent.mouseMove(window, { clientX: 60, clientY: 8 * HOUR });
    fireEvent.mouseUp(window);
    await screen.findByPlaceholderText(/title/i);
    const moved = blockIn(target);
    expect(moved && hoursOf(moved)).toEqual([8, height]);
  });

  it('is made longer by its bottom edge and earlier by its top edge', async () => {
    const { col, block } = await setup();
    const [top, height] = hoursOf(block);
    const edges = () => blockIn(col)?.querySelectorAll('.cursor-ns-resize') ?? [];

    fireEvent.mouseDown(edges()[1], { button: 0, clientY: (top + height) * HOUR });
    fireEvent.mouseMove(window, { clientY: (top + height + 1) * HOUR });
    fireEvent.mouseUp(window);
    await screen.findByPlaceholderText(/title/i);
    expect(hoursOf(blockIn(col)!)).toEqual([top, height + 1]);

    fireEvent.mouseDown(edges()[0], { button: 0, clientY: top * HOUR });
    fireEvent.mouseMove(window, { clientY: (top - 1) * HOUR });
    fireEvent.mouseUp(window);
    await screen.findByPlaceholderText(/title/i);
    expect(hoursOf(blockIn(col)!)).toEqual([top - 1, height + 2]);
  });

  it('leaves the grid for the all-day row when the event takes the whole day', async () => {
    const { col } = await setup();
    // The "when" row of the card opens its fields.
    fireEvent.click(screen.getByRole('button', { name: /Wednesday, Oct 7/ }));
    fireEvent.click(await screen.findByRole('switch', { name: 'All day' }));
    await waitFor(() => expect(blockIn(col)).toBeNull());
  });

  it('follows a time typed in the card', async () => {
    const { col, block } = await setup();
    const [, height] = hoursOf(block);
    fireEvent.click(screen.getByRole('button', { name: /Wednesday, Oct 7/ }));
    fireEvent.change(await screen.findByLabelText('Start'), { target: { value: '06:30' } });
    await waitFor(() => expect(hoursOf(blockIn(col)!)).toEqual([6.5, height]));
  });

  it.each(['day', '4day'])('shows in the %s view too', async (view) => {
    const { block } = await setup(view);
    expect(block).toBeInTheDocument();
  });
});

