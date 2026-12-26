import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { en } from '@weldsuite/i18n/locales/en';
import type { PanelEventRow, PanelEventsSpec } from '@weldsuite/app-api-client/schemas/weldpanel-query';
import { resetCurrentProjectChoice } from '../lib/use-current-project';
import { makeProject } from '../test-fixtures';
import EventsPage from './page';

const state = vi.hoisted(() => ({
  perms: new Set<string>(),
  paged: {} as Record<string, unknown>,
  tail: {} as Record<string, unknown>,
  specs: [] as { spec: unknown; enabled: boolean }[],
  tailSpecs: [] as { spec: unknown; enabled: boolean }[],
  open: vi.fn(),
  mark: vi.fn(),
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: english, language: 'en', format: interpolate }) };
});
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: () => undefined }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: (key: string) => state.perms.has(key) }));
vi.mock('@/contexts/workspace-context', () => ({ useWorkspaceId: () => 'ws_1' }));
vi.mock('@/components/object-panel', () => ({
  useObjectPanel: () => ({ open: state.open }),
  useObjectPanelUrlSync: () => undefined,
  useObjectPanelNavigationReporter: () => () => undefined,
}));
vi.mock('@/lib/router', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/hooks/queries/use-weldpanel-analysis-queries', async (original) => ({
  ...(await original<object>()),
  useWeldPanelCustomEvents: () => ({ data: [] }),
  useWeldPanelComputedProperties: () => ({ data: [] }),
  useWeldPanelGroupTypes: () => ({ data: [] }),
}));
vi.mock('@/hooks/queries/use-weldpanel-queries', () => ({
  useWeldPanelProjects: () => ({ data: [makeProject({ id: 'wpp_1' })], isLoading: false, isError: false, refetch: vi.fn() }),
  useWeldPanelCohorts: () => ({ data: [] }),
  useWeldPanelLexicon: () => ({ data: { events: [{ name: 'Purchase', hidden: false, verified: true, count30d: 4 }], properties: [] } }),
  useSetWeldPanelBotMark: () => ({ mutateAsync: state.mark, isPending: false }),
  useWeldPanelEvents: (spec: PanelEventsSpec, options: { enabled: boolean }) => {
    state.specs.push({ spec, enabled: options.enabled });
    return state.paged;
  },
  useWeldPanelEventsTail: (spec: PanelEventsSpec, options: { enabled: boolean }) => {
    state.tailSpecs.push({ spec, enabled: options.enabled });
    return state.tail;
  },
}));

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const te = en.weldpanel.observe.events;

function makeEvent(overrides: Partial<PanelEventRow> = {}): PanelEventRow {
  return {
    eventId: 'ev_1',
    name: 'Purchase',
    ts: '2026-11-14T11:00:00.250Z',
    distinctId: 'usr_1',
    userId: 'usr_1',
    sessionId: 'ses_1',
    url: 'https://example.com/checkout',
    path: '/checkout',
    title: 'Checkout',
    referrer: null,
    utmSource: null,
    utmMedium: null,
    utmCampaign: null,
    country: 'NL',
    region: null,
    city: 'Utrecht',
    deviceType: 'desktop',
    browser: 'Firefox',
    os: 'Linux',
    detail: null,
    lib: 'web',
    properties: { $user_id: 'usr_1', amount: 12, coupon: null },
    ...overrides,
  };
}

const lastSpec = () => state.specs[state.specs.length - 1]! as { spec: PanelEventsSpec; enabled: boolean };
const lastTail = () => state.tailSpecs[state.tailSpecs.length - 1]! as { spec: PanelEventsSpec; enabled: boolean };
const openFirst = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getAllByRole('button', { name: 'View' })[0]!);
  return screen.findByRole('dialog');
};

describe('Events', () => {
  beforeEach(() => {
    state.perms = new Set(['panel_people:read', 'panel_reports:read', 'panel_recordings:read']);
    state.paged = { data: { events: [makeEvent()] }, error: null, isLoading: false, isFetchingNextPage: false, hasNextPage: false, fetchNextPage: vi.fn(), refetch: vi.fn() };
    state.tail = { data: { result: { events: [makeEvent({ eventId: 'ev_2', name: 'Newest' })] } }, error: null, isLoading: false, refetch: vi.fn() };
    state.specs = [];
    state.tailSpecs = [];
    state.open.mockReset();
    window.localStorage.clear();
    resetCurrentProjectChoice();
  });

  afterEach(() => vi.unstubAllGlobals());

  it.each(['panel_people:read', 'panel_reports:read'])('asks for nothing without %s', (missing) => {
    state.perms.delete(missing);
    render(<EventsPage />);
    expect(screen.getByText(en.weldpanel.observe.common.noPermission)).toBeInTheDocument();
    expect(state.specs).toHaveLength(0);
  });

  it('lists the events of the period and loads older ones', async () => {
    state.paged = { ...state.paged, hasNextPage: true };
    // The sentinel under the list is in view: scrolling down loads the next page.
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(private readonly callback: IntersectionObserverCallback) {}
        observe() {
          this.callback([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
        }
        disconnect() {}
        unobserve() {}
      },
    );
    render(<EventsPage />);
    expect(screen.getByText('Purchase')).toBeInTheDocument();
    expect(screen.getByText('/checkout')).toBeInTheDocument();
    expect(lastSpec()).toMatchObject({ enabled: true, spec: { kind: 'events', projectId: 'wpp_1', dateRange: { preset: '30d' }, events: [], filters: [] } });
    await waitFor(() => expect(state.paged.fetchNextPage).toHaveBeenCalled());
  });

  it('shows an event with its own properties before the SDK ones, and links to the person and the visit', async () => {
    const user = userEvent.setup();
    render(<EventsPage />);
    const sheet = await openFirst(user);
    const labels = within(sheet).getAllByRole('term').map((term) => term.textContent);
    expect(labels.slice(0, 3)).toEqual(['amount', 'coupon', '$user_id']);
    expect(within(sheet).getByText('Utrecht, Netherlands')).toBeInTheDocument();
    // No referrer or campaign: those rows are left out.
    expect(labels).not.toContain(te.fields.referrer);
    expect(within(sheet).getByRole('link', { name: te.openSession })).toHaveAttribute('href', '/weldpanel/recordings/ses_1?project=wpp_1');
    await user.click(within(sheet).getByRole('button', { name: te.openPerson }));
    expect(state.open).toHaveBeenCalledWith(expect.objectContaining({ type: 'panel_person' }));
  });

  it('offers no profile for an anonymous visitor, and no visit without the recordings permission', async () => {
    state.perms.delete('panel_recordings:read');
    state.paged = { ...state.paged, data: { events: [makeEvent({ userId: null, distinctId: 'anon_4f2a9c', properties: {} })] } };
    const user = userEvent.setup();
    render(<EventsPage />);
    const sheet = await openFirst(user);
    expect(within(sheet).queryByRole('button', { name: te.openPerson })).toBeNull();
    expect(within(sheet).queryByRole('link', { name: te.openSession })).toBeNull();
    expect(within(sheet).getByText(te.noProperties)).toBeInTheDocument();
  });

  it('narrows to one event and one person from the sheet, and back', async () => {
    const user = userEvent.setup();
    render(<EventsPage />);
    await user.click(within(await openFirst(user)).getByRole('button', { name: te.onlyEvent }));
    expect(lastSpec().spec.events).toEqual(['Purchase']);
    await user.click(within(await openFirst(user)).getByRole('button', { name: te.onlyPerson }));
    await waitFor(() => expect(lastSpec().spec.distinctId).toBe('usr_1'));
    await user.click(screen.getByRole('button', { name: te.removeEvent.replace('{event}', 'Purchase') }));
    expect(lastSpec().spec.events).toEqual([]);
  });

  it('marks the visitor of an event as a bot, only for someone who manages the project', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<EventsPage />);
    const markAsBot = { name: en.weldpanel.observe.bots.markAsBot };
    expect(within(await openFirst(user)).queryByRole('button', markAsBot)).toBeNull();
    unmount();

    state.perms.add('panel_projects:manage');
    state.mark.mockReset().mockResolvedValue([]);
    render(<EventsPage />);
    await user.click(within(await openFirst(user)).getByRole('button', markAsBot));
    expect(state.mark).toHaveBeenCalledWith({ visitorId: 'usr_1', mark: 'bot' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('adds an event from the picker', async () => {
    const user = userEvent.setup();
    render(<EventsPage />);
    await user.click(screen.getByRole('combobox', { name: te.addEvent }));
    await user.click(await screen.findByRole('option', { name: /Purchase/ }));
    expect(lastSpec().spec.events).toEqual(['Purchase']);
  });

  it('tails the newest events while live, and stops asking when switched off', async () => {
    state.paged = { ...state.paged, hasNextPage: true };
    const user = userEvent.setup();
    render(<EventsPage />);
    expect(lastTail().enabled).toBe(false);
    await user.click(screen.getByRole('switch', { name: te.live }));
    expect(screen.getByText('Newest')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(te.liveNote);
    expect(lastSpec().enabled).toBe(false);
    expect(lastTail()).toMatchObject({ enabled: true, spec: { limit: 100 } });
    await user.click(screen.getByRole('switch', { name: te.live }));
    expect(lastTail().enabled).toBe(false);
    expect(screen.getByText('Purchase')).toBeInTheDocument();
  });

  it('says so when nothing matches', () => {
    state.paged = { ...state.paged, data: { events: [] } };
    render(<EventsPage />);
    expect(screen.getByText(te.emptyTitle)).toBeInTheDocument();
  });
});
