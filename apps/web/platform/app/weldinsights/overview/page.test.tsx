import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { PermissionProvider } from '@weldsuite/permissions/react';
import type { AnalyticsMetricsResponse } from '@weldsuite/app-api-client/schemas/analytics';

const router = vi.hoisted(() => ({ search: {} as Record<string, unknown>, navigate: vi.fn() }));
vi.mock('@tanstack/react-router', () => ({
  useSearch: () => router.search,
  useNavigate: () => router.navigate,
}));
vi.mock('@/lib/router', () => ({
  Link: ({ href, children, ...rest }: { href: string; children?: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({ getClient: () => Promise.resolve(api) }),
}));

const installed = vi.hoisted(() => ({ codes: [] as string[] }));
vi.mock('@/hooks/use-installed-apps', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-installed-apps')>()),
  useInstalledApps: () => ({
    isLoading: false,
    data: installed.codes.map((appCode) => ({ id: appCode, appCode, name: appCode, status: 'active' })),
  }),
}));

import { BreadcrumbProvider } from '@/contexts/breadcrumb-context';
import InsightsOverviewPage from './page';

function answer(app: string, id: string, labelKey: string, value: number): AnalyticsMetricsResponse {
  return {
    app,
    asOf: '2026-12-18T14:32:00Z',
    range: {
      key: 'last_30_days',
      from: '2026-11-19',
      to: '2026-12-18',
      timeZone: 'Europe/Amsterdam',
      bucket: 'day',
      previous: { from: '2026-10-20', to: '2026-11-18' },
      limited: false,
    },
    metrics: [
      { id, app, labelKey, description: id, kind: 'count', polarity: 'higher_is_better', buckets: [], dimensions: [], filters: [], compare: true, source: 'live', headline: true },
    ],
    results: [
      {
        id,
        value: { kind: 'count', value },
        previous: { kind: 'count', value: value - 10 },
        change: { direction: 'up', percent: 12.5, good: true },
        series: null,
        breakdown: null,
        error: null,
      },
    ],
  };
}

const ANSWERS: Record<string, AnalyticsMetricsResponse> = {
  '/crm-analytics/metrics': answer('weldcrm', 'crm.new_leads', 'crm.newLeads', 1284),
  '/mail-analytics/metrics': answer('weldmail', 'mail.sent', 'mail.sent', 912),
  '/forms-analytics/metrics': answer('weldforms', 'forms.submissions', 'forms.submissions', 77),
};

function renderPage(permissions: string[], role = 'MEMBER') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider initialLanguage="en">
        <PermissionProvider permissions={permissions} role={role} app="weldinsights" enforceApp>
          <BreadcrumbProvider>
            <InsightsOverviewPage />
          </BreadcrumbProvider>
        </PermissionProvider>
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
  api.post.mockReset();
  api.post.mockImplementation((path: string) => {
    const found = ANSWERS[path];
    return found ? Promise.resolve({ data: found }) : Promise.reject(new Error(`unexpected ${path}`));
  });
  installed.codes = ['weldcrm', 'weldmail', 'weldstash', 'weldforms', 'weldsign', 'weldinsights'];
});
afterEach(cleanup);

const READ = [
  'weldinsights:dashboards:read',
  'weldcrm:companies:read',
  'weldcrm:analytics:read',
  'weldmail:messages:read',
  'weldmail:analytics:read',
  'weldforms:forms:read',
  'weldforms:analytics:read',
  // Can open WeldStash but may not read its Analytics.
  'weldstash:products:read',
];

describe('InsightsOverviewPage', () => {
  it('shows a section only for an installed app the member can open and whose Analytics they may read', async () => {
    renderPage(READ);

    expect(await screen.findByRole('heading', { name: 'WeldCRM' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'WeldMail' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'WeldForms' })).toBeTruthy();
    // Installed but no Analytics grant, or no access to the app at all.
    expect(screen.queryByRole('heading', { name: 'WeldStash' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'WeldSign' })).toBeNull();

    const crm = screen.getByRole('region', { name: 'WeldCRM' });
    expect(await within(crm).findByText('1,284')).toBeTruthy();
    expect(within(crm).getByText('New leads')).toBeTruthy();
    expect(within(crm).getByText('up 12.5% compared with the previous period')).toBeTruthy();
    expect(within(crm).getByRole('link', { name: /All WeldCRM analytics/ }).getAttribute('href')).toBe('/weldcrm/analytics');

    // One request per shown app: the headlines, compared, for the default range.
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(3));
    expect(api.post).toHaveBeenCalledWith('/crm-analytics/metrics', {
      range: 'last_30_days',
      compare: true,
      headlines: true,
    });
    expect(api.post).not.toHaveBeenCalledWith('/stash-analytics/metrics', expect.anything());
    expect(api.post).not.toHaveBeenCalledWith('/sign-analytics/metrics', expect.anything());
  });

  it('leaves out an app that is not installed in the workspace', async () => {
    installed.codes = ['weldcrm', 'weldinsights'];
    renderPage(READ);

    expect(await screen.findByRole('heading', { name: 'WeldCRM' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'WeldMail' })).toBeNull();
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
  });

  it('shows every installed app to the owner', async () => {
    api.post.mockImplementation((path: string) =>
      Promise.resolve({ data: ANSWERS[path] ?? answer('weldstash', 'stash.units_in', 'stash.unitsIn', 5) }),
    );
    renderPage(['*'], 'OWNER');

    for (const name of ['WeldCRM', 'WeldMail', 'WeldStash', 'WeldForms', 'WeldSign']) {
      expect(await screen.findByRole('heading', { name })).toBeTruthy();
    }
  });

  it('keeps the other sections when one app fails, and retries only that one', async () => {
    let mailFails = true;
    api.post.mockImplementation((path: string) => {
      if (path === '/mail-analytics/metrics' && mailFails) return Promise.reject(new Error('boom'));
      const found = ANSWERS[path];
      return found ? Promise.resolve({ data: found }) : Promise.reject(new Error(`unexpected ${path}`));
    });
    renderPage(READ);

    const mail = await screen.findByRole('region', { name: 'WeldMail' });
    expect(await within(mail).findByText('The numbers of WeldMail could not be loaded.')).toBeTruthy();
    // The others are drawn.
    expect(await within(screen.getByRole('region', { name: 'WeldCRM' })).findByText('1,284')).toBeTruthy();
    expect(await within(screen.getByRole('region', { name: 'WeldForms' })).findByText('77')).toBeTruthy();

    mailFails = false;
    within(mail).getByRole('button', { name: 'Try again' }).click();
    expect(await within(screen.getByRole('region', { name: 'WeldMail' })).findByText('912')).toBeTruthy();
  });

  it('says so when no app has numbers the member can read', async () => {
    renderPage(['weldinsights:dashboards:read']);

    expect(await screen.findByText('No numbers to show yet')).toBeTruthy();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('asks for the range from the address', async () => {
    router.search = { range: 'last_7_days', compare: 'false' };
    renderPage(READ);

    await waitFor(() => expect(api.post).toHaveBeenCalled());
    expect(api.post).toHaveBeenCalledWith('/crm-analytics/metrics', {
      range: 'last_7_days',
      compare: false,
      headlines: true,
    });
  });
});
