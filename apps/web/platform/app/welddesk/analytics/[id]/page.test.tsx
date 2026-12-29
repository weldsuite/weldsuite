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

  it('puts the saved title back when the edits are cancelled', async () => {
    const { user } = open();
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    await user.click(within(screen.getByRole('heading', { level: 1, name: 'Weekly' }).parentElement!).getByRole('button'));
    await user.type(screen.getByDisplayValue('Weekly'), ' and more{Enter}');
    await user.click(within(screen.getByText('Every week').parentElement!).getByRole('button'));
    await user.type(screen.getByDisplayValue('Every week'), '!{Enter}');
    await screen.findByText('Every week!');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await heading('Weekly');
    expect(screen.getByText('Every week')).toBeInTheDocument();
    expect(mocks.client.patch).not.toHaveBeenCalled();
  });

  describe('its charts', () => {
    async function pickFromChartMenu(user: ReturnType<typeof userEvent.setup>, item: string) {
      await user.click(await screen.findByRole('button', { name: 'Edit' }));
      await user.click(document.querySelector('.drag-handle + [aria-haspopup="menu"]')!);
      await user.click(await screen.findByRole('menuitem', { name: item }));
    }

    it('shows a copy once it is made', async () => {
      mocks.client.post.mockImplementation(async (path: string, body: { title: string }) => {
        if (path === '/helpdesk-analytics/charts') charts.rep_a.push({ id: 'ch_copy', title: body.title });
        return { data: { id: 'ch_copy' } };
      });
      const { user } = open();
      await pickFromChartMenu(user, 'Duplicate Chart');
      await screen.findByText(/^Tickets created.+/);
      expect(mocks.client.post).toHaveBeenCalledWith(
        '/helpdesk-analytics/charts',
        expect.objectContaining({ reportId: 'rep_a', entity: 'tickets', metric: 'tickets_created' }),
      );
    });

    it('stay when copying or deleting fails', async () => {
      const { user } = open();
      await heading('Weekly');
      mocks.client.post.mockRejectedValue(new ApiError('Server error', 500));
      await pickFromChartMenu(user, 'Duplicate Chart');
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to add chart'));
      mocks.client.delete.mockRejectedValue(new ApiError('Server error', 500));
      await user.click(document.querySelector('.drag-handle + [aria-haspopup="menu"]')!);
      await user.click(await screen.findByRole('menuitem', { name: 'Delete Chart' }));
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to delete chart'));
      expect(screen.getByText('Tickets created')).toBeInTheDocument();
    });

    it('are gone once deleted', async () => {
      mocks.client.delete.mockImplementation(async () => {
        charts.rep_a = [];
        return { data: { id: 'ch_a' } };
      });
      const { user } = open();
      await pickFromChartMenu(user, 'Delete Chart');
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));
      await screen.findByText('Add your first chart to start visualizing your data');
      expect(mocks.client.delete).toHaveBeenCalledWith('/helpdesk-analytics/charts/ch_a');
    });
  });

  describe.each([
    ['with charts', false],
    ['without charts', true],
  ])('the report picker %s', (_name, empty) => {
    beforeEach(() => {
      if (empty) charts.rep_a = [];
    });

    async function pick(user: ReturnType<typeof userEvent.setup>, item: string) {
      await user.click((await screen.findAllByRole('combobox'))[0]);
      await user.click(await screen.findByRole('option', { name: item }));
    }

    async function create(user: ReturnType<typeof userEvent.setup>) {
      await pick(user, 'New Report');
      const dialog = within(await screen.findByRole('dialog'));
      await user.type(dialog.getByLabelText('Title'), 'Yearly{Enter}');
    }

    it('opens another report', async () => {
      const { user } = open();
      await pick(user, 'Monthly');
      expect(mocks.router.push).toHaveBeenCalledWith(`${LIST}/rep_b`);
    });

    it('opens a new report', async () => {
      mocks.client.post.mockResolvedValue({ data: { id: 'rep_new' } });
      const { user } = open();
      await create(user);
      await waitFor(() => expect(mocks.router.push).toHaveBeenCalledWith(`${LIST}/rep_new`));
    });

    it('keeps the dialog when creating fails', async () => {
      mocks.client.post.mockRejectedValue(new ApiError('Server error', 500));
      const { user } = open();
      await create(user);
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to create report'));
      expect(screen.getByLabelText('Title')).toHaveValue('Yearly');
    });

    it('goes to the next report after deleting this one, and stays when that fails', async () => {
      const { user } = open();
      const confirmDelete = async () => {
        await pick(user, 'Delete');
        await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));
      };
      mocks.client.delete.mockRejectedValueOnce(new ApiError('Server error', 500));
      await confirmDelete();
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to delete report'));
      expect(mocks.router.push).not.toHaveBeenCalled();
      mocks.client.delete.mockResolvedValue({ data: { id: 'rep_a' } });
      await confirmDelete();
      await waitFor(() => expect(mocks.router.push).toHaveBeenCalledWith(`${LIST}/rep_b`));
    });
  });
});
