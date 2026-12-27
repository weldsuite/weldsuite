import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@weldsuite/i18n/provider';
import type { AnalyticsMetric, AnalyticsOverview } from '@weldsuite/app-api-client/schemas/analytics';

const router = vi.hoisted(() => ({ search: {} as Record<string, unknown>, navigate: vi.fn() }));
vi.mock('@tanstack/react-router', () => ({
  useSearch: () => router.search,
  useNavigate: () => router.navigate,
}));

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({ getClient: () => Promise.resolve(api) }),
}));

const member = vi.hoisted(() => ({ permissions: [] as string[] }));
vi.mock('@weldsuite/permissions/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@weldsuite/permissions/react')>()),
  usePermissionsMaybe: () => ({ can: (permission: string) => member.permissions.includes(permission) }),
}));

vi.mock('@/hooks/queries/use-settings-queries', () => ({
  isListedInStore: () => true,
  useAvailableApps: () => ({ data: [] }),
  useWorkspaceMemberDirectory: (enabled: boolean) => ({
    data: enabled
      ? { data: [{ userId: 'user_priya', name: 'Priya Shah' }, { userId: 'user_alex', name: 'Alex Morgan' }] }
      : undefined,
  }),
}));

import CrmAnalyticsPage from './page';

const metric = (id: string, labelKey: string, kind: AnalyticsMetric['kind']): AnalyticsMetric => ({
  id, app: 'weldcrm', labelKey, description: id, kind, polarity: 'higher_is_better', buckets: ['day'],
  dimensions: ['stage'], filters: ['ownerId'], compare: true, source: 'live', headline: false,
});
const counts = (values: number[]) =>
  values.map((value, i) => ({ start: `2026-12-0${i + 1}`, value: { kind: 'count' as const, value } }));
const share = (numerator: number, denominator: number) => ({
  kind: 'ratio' as const, numerator, denominator, value: numerator / denominator,
});

const overview: AnalyticsOverview = {
  app: 'weldcrm',
  asOf: '2026-12-18T14:32:00Z',
  range: { key: 'last_7_days', from: '2026-12-01', to: '2026-12-03', timeZone: 'UTC', bucket: 'day', previous: null, limited: false },
  metrics: [
    metric('crm.deals_won', 'crm.dealsWon', 'count'),
    metric('crm.deals_lost', 'crm.dealsLost', 'count'),
    metric('crm.new_leads', 'crm.newLeads', 'count'),
    metric('crm.stage_conversion', 'crm.stageConversion', 'ratio'),
  ],
  kpis: [{ metric: 'crm.deals_won', value: { kind: 'count', value: 6 }, previous: null, change: null }],
  series: [
    { metric: 'crm.deals_won', bucket: 'day', points: counts([1, 2, 3]), previous: null },
    { metric: 'crm.deals_lost', bucket: 'day', points: counts([0, 4, 5]), previous: null },
    { metric: 'crm.new_leads', bucket: 'day', points: counts([7, 8, 9]), previous: null },
  ],
  breakdowns: [
    {
      metric: 'crm.stage_conversion',
      dimension: 'stage',
      rows: [
        { key: 'stg_lead', label: 'Lead', value: share(3, 10), previous: null },
        { key: 'stg_offer', label: 'Offer', value: share(4, 5), previous: null },
      ],
      other: null,
    },
  ],
};

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider initialLanguage="en">
        <CrmAnalyticsPage />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
});

beforeEach(() => {
  router.search = {};
  router.navigate.mockReset();
  member.permissions = ['opportunities:scope:all'];
  api.get.mockReset();
  api.get.mockResolvedValue({ data: overview });
});
afterEach(cleanup);

describe('weldcrm Analytics', () => {
  it('draws the deals won and lost in one chart', async () => {
    renderPage();
    const table = await screen.findByRole('table', { name: 'Won and lost deals' });
    const cells = within(table).getAllByRole('row').map((row) => row.textContent);
    expect(cells).toEqual(['WonLost', 'Dec 110', 'Dec 224', 'Dec 335']);
    // The lost deals have no chart of their own; the leads keep the standard one.
    expect(screen.getAllByRole('table')).toHaveLength(2);
    expect(screen.getByRole('table', { name: 'New leads over time' })).toBeTruthy();
  });

  it('shows per stage how many deals moved on, in pipeline order', async () => {
    renderPage();
    const meters = await screen.findAllByRole('meter');
    expect(meters.map((meter) => [meter.getAttribute('aria-label'), meter.getAttribute('aria-valuetext')])).toEqual([
      ['Lead', '30% \u00b7 3 of 10'],
      ['Offer', '80% \u00b7 4 of 5'],
    ]);
  });

  it('writes a picked owner into the address', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('combobox', { name: 'Owner' }));
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['All owners', 'Alex Morgan', 'Priya Shah']);
    await user.click(screen.getByRole('option', { name: 'Priya Shah' }));
    const call = router.navigate.mock.calls.at(-1)?.[0] as { search: (prev: Record<string, unknown>) => Record<string, unknown> };
    expect(call.search({ range: 'last_7_days' })).toEqual({ range: 'last_7_days', ownerId: 'user_priya' });
  });

  it('asks for the numbers of the owner in the address', async () => {
    router.search = { range: 'last_7_days', ownerId: 'user_gone' };
    renderPage();
    await screen.findByRole('table', { name: 'Won and lost deals' });
    expect(api.get).toHaveBeenCalledWith('/crm-analytics/overview?range=last_7_days&compare=true&ownerId=user_gone');
    // Someone who left is not in the directory; the picker still shows a filter is on.
    expect(screen.getByRole('combobox', { name: 'Owner' }).textContent).toBe('Former member');
  });

  it('has no owner filter for someone who sees only their own records', async () => {
    member.permissions = [];
    router.search = { ownerId: 'user_priya' };
    renderPage();
    await screen.findByRole('table', { name: 'Won and lost deals' });
    expect(screen.queryByRole('combobox', { name: 'Owner' })).toBeNull();
    expect(api.get).toHaveBeenCalledWith('/crm-analytics/overview?range=last_30_days&compare=true');
  });
});
