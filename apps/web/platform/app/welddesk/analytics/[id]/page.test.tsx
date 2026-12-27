import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiError } from '@weldsuite/api-client';
import { I18nProvider } from '@weldsuite/i18n/provider';
import HelpdeskAnalyticsReportPage from './page';

const LIST = '/welddesk/reports/custom';

const mocks = vi.hoisted(() => ({
  reportId: 'rep_a',
  router: { push: vi.fn(), replace: vi.fn() },
  client: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/lib/router', () => ({ useParams: () => ({ id: mocks.reportId }), useRouter: () => mocks.router }));
vi.mock('@/lib/api/use-app-api', () => {
  const api = { getClient: async () => mocks.client };
  return { useAppApiClient: () => api };
});
vi.mock('../schedules/report-share-actions', () => ({ ReportShareActions: () => null }));
vi.mock('react-grid-layout', () => ({ default: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));

/** What the server has. */
let reports: Array<{ id: string; title: string; description: string }>;
let charts: Record<string, Array<{ id: string; title: string }>>;

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mocks.reportId = 'rep_a';
  reports = [
    { id: 'rep_a', title: 'Weekly', description: 'Every week' },
    { id: 'rep_b', title: 'Monthly', description: 'Every month' },
  ];
  charts = { rep_a: [{ id: 'ch_a', title: 'Tickets created' }], rep_b: [{ id: 'ch_b', title: 'Satisfaction' }] };
  mocks.client.get.mockImplementation(async (path: string) => {
    if (path === '/helpdesk-analytics') return { data: reports };
    const [, id, sub] = /^\/helpdesk-analytics\/reports\/([^/]+)(\/charts)?$/.exec(path) ?? [];
    const report = reports.find((r) => r.id === id);
    if (!report) throw new ApiError('Not found', 404);
    return {
      data: sub
        ? charts[id].map((chart) => ({ ...chart, reportId: id, chartType: 'area-chart', entity: 'tickets', metric: 'tickets_created' }))
        : { ...report },
    };
  });
  mocks.client.post.mockResolvedValue({ data: {} });
  mocks.client.patch.mockImplementation(async (path: string, body: { title?: string; description?: string }) => {
    const report = reports.find((r) => path === `/helpdesk-analytics/${r.id}`);
    if (report) Object.assign(report, body);
    return { data: {} };
  });
});

function open() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const page = () => (
    <QueryClientProvider client={queryClient}>
      <I18nProvider initialLanguage="en">
        <HelpdeskAnalyticsReportPage />
      </I18nProvider>
    </QueryClientProvider>
  );
  const { rerender } = render(page());
  return {
    user: userEvent.setup(),
    /** Another report is opened: the same page, with another id. */
    goTo: (id: string) => {
      mocks.reportId = id;
      rerender(page());
    },
  };
}

const heading = (name: string) => screen.findByRole('heading', { level: 1, name });

async function rename(user: ReturnType<typeof userEvent.setup>, from: string, to: string) {
  await user.click(await screen.findByRole('button', { name: 'Edit' }));
  const title = screen.getByRole('heading', { level: 1, name: from });
  await user.click(within(title.parentElement!).getByRole('button'));
  const input = screen.getByDisplayValue(from);
  await user.clear(input);
  await user.type(input, `${to}{Enter}`);
  await user.click(screen.getByRole('button', { name: 'Save Layout' }));
}

describe('a custom report', () => {
  it('stays on the page while the report is loading', async () => {
    open();
    expect(mocks.router.replace).not.toHaveBeenCalled();
    await heading('Weekly');
    expect(mocks.router.replace).not.toHaveBeenCalled();
  });

  it('goes back to the list when the report is gone', async () => {
    mocks.reportId = 'rep_gone';
    open();
    await waitFor(() => expect(mocks.router.replace).toHaveBeenCalledWith(LIST));
  });

  it('stays when the report could not be loaded, and tries again on request', async () => {
    const answer = mocks.client.get.getMockImplementation()!;
    mocks.client.get.mockRejectedValue(new ApiError('Server error', 500));
    const { user } = open();
    await screen.findByRole('alert');
    expect(mocks.router.replace).not.toHaveBeenCalled();
    mocks.client.get.mockImplementation(answer);
    await user.click(screen.getByRole('button', { name: /retry|try again/i }));
    await heading('Weekly');
  });

  it('renames the report that is open after switching from another one', async () => {
    const { user, goTo } = open();
    await heading('Weekly');
    goTo('rep_b');
    await heading('Monthly');
    await rename(user, 'Monthly', 'Per month');
    await waitFor(() =>
      expect(mocks.client.patch).toHaveBeenCalledWith('/helpdesk-analytics/rep_b', { title: 'Per month', description: 'Every month' }),
    );
    await screen.findByRole('button', { name: 'Edit' });
    expect(reports.map((r) => r.title)).toEqual(['Weekly', 'Per month']);
    goTo('rep_a');
    await heading('Weekly');
    goTo('rep_b');
    await heading('Per month');
  });

  it('drops the edits of a report that was left', async () => {
    const { user, goTo } = open();
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    goTo('rep_b');
    await heading('Monthly');
    expect(screen.queryByRole('button', { name: 'Save Layout' })).not.toBeInTheDocument();
  });

  it('keeps the page and the edits when saving fails', async () => {
    mocks.client.patch.mockRejectedValue(new ApiError('Server error', 500));
    const { user } = open();
    await rename(user, 'Weekly', 'Every Monday');
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to save report'));
    await heading('Every Monday');
    expect(screen.getByRole('button', { name: 'Save Layout' })).toBeEnabled();
  });

  it('says so when the role does not allow the change', async () => {
    mocks.client.patch.mockRejectedValue(new ApiError('Forbidden', 403));
    const { user } = open();
    await rename(user, 'Weekly', 'Every Monday');
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Your role does not let you change reports')));
  });
});
