import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { sampleChartPoints } from '../_components/chart-preview';
import WorkspaceBuilder from './page';
import ProjectBuilder from '../../project/[projectId]/analytics/builder/page';

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  reportId: 'rep_1' as string | null,
  createChart: vi.fn(),
  getChartsData: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/lib/router', async (original) => ({
  ...(await original<object>()),
  useRouter: () => ({ push: mocks.push }),
  useParams: () => ({ projectId: 'prj_1' }),
  useSearchParams: () => new URLSearchParams(mocks.reportId ? { reportId: mocks.reportId } : {}),
}));
vi.mock('@/app/weldflow/lib/api-client', () => ({ analyticsApi: { createChart: mocks.createChart, getChartsData: mocks.getChartsData } }));
vi.mock('@/hooks/queries/use-projects-queries', () => ({
  projectKeys: { analyticsCharts: (id: string) => ['charts', id], analyticsReport: (id: string) => ['report', id], analyticsReports: () => ['reports'] },
  useCreateProjectAnalyticsChart: () => ({
    isPending: false,
    mutateAsync: async ({ reportId, data, ...rest }: { reportId: string; data?: object }) => {
      const result = await mocks.createChart(reportId, data ?? rest);
      if (!result.success) throw new Error(result.error);
      return result;
    },
  }),
}));
// The chart itself is a library drawing: what it is given is what matters here.
vi.mock('../_components/analytics-chart', () => ({
  AnalyticsChartView: ({ points, chartType, metric }: { points: unknown[]; chartType: string; metric?: string }) => (
    <div data-testid="chart">{`${chartType} ${metric ?? 'sample'} ${points.length}`}</div>
  ),
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.reportId = 'rep_1';
  mocks.createChart.mockResolvedValue({ success: true });
  mocks.getChartsData.mockResolvedValue({ success: true, data: { preview: [{ label: 'Mon', value: 3 }] } });
});

const builders = [
  { name: 'workspace', Page: WorkspaceBuilder, base: '/weldflow/analytics' },
  { name: 'project', Page: ProjectBuilder, base: '/weldflow/project/prj_1/analytics' },
];

describe.each(builders)('the $name chart builder', ({ Page, base }) => {
  function open() {
    render(
      <I18nProvider initialLanguage="en">
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <Page />
        </QueryClientProvider>
      </I18nProvider>,
    );
    const user = userEvent.setup();
    const pick = async (field: string | RegExp, option: string | RegExp) => {
      await user.click(screen.getByRole('button', { name: field }));
      await user.click(await screen.findByRole('menuitem', { name: option }));
    };
    return { user, pick, add: () => user.click(screen.getByRole('button', { name: 'Add Chart' })) };
  }

  it('shows a sample of the chart picked before there is any data', async () => {
    const { user } = open();
    expect(screen.getByTestId('chart')).toHaveTextContent('area-chart sample 7');
    await user.click(screen.getAllByRole('button')[0]!);
    const types = await screen.findAllByRole('menuitem');
    await user.click(types[types.length - 1]!);
    expect(screen.getByTestId('chart')).toHaveTextContent(/^radial-text sample 5$/);
  });

  it('marks what is missing, one field at a time, and puts the caret there', async () => {
    const { user, add, pick } = open();
    await add();
    expect(screen.getByText('Title is required')).toBeInTheDocument();
    expect(screen.getByText('Entity is required')).toBeInTheDocument();
    expect(screen.queryByText('Metric is required')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Title')).toHaveFocus();
    await user.type(screen.getByLabelText('Title'), 'Mine');
    expect(screen.queryByText('Title is required')).not.toBeInTheDocument();
    await add();
    expect(screen.getByLabelText('Entity')).toHaveFocus();
    await pick('Entity', 'Tasks');
    expect(screen.getByText('Metric is required')).toBeInTheDocument();
    await add();
    expect(screen.getByLabelText('Metric')).toHaveFocus();
    expect(mocks.createChart).not.toHaveBeenCalled();
  });

  it('is filled in by its metric, and added to the report', async () => {
    const { user, add, pick } = open();
    await user.type(screen.getByLabelText('Description'), 'Only mine');
    await pick('Entity', 'Tasks');
    await pick('Metric', /^Overdue/);
    expect(screen.getByLabelText<HTMLInputElement>('Title').value).toMatch(/^Tasks - Overdue/);
    expect(screen.getByLabelText('Description')).toHaveValue('Only mine');
    await waitFor(() => expect(screen.getByTestId('chart')).toHaveTextContent('area-chart overdue_tasks 1'));
    await add();
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith(`${base}/rep_1`));
    expect(mocks.createChart).toHaveBeenCalledWith('rep_1', expect.objectContaining({ entity: 'tasks', metric: 'overdue_tasks', description: 'Only mine' }));
  });

  it('says so when the chart could not be added, or its data not be read', async () => {
    mocks.getChartsData.mockResolvedValue({ success: false });
    mocks.createChart.mockResolvedValue({ success: false });
    const { add, pick } = open();
    await pick('Entity', 'Tasks');
    await pick('Metric', /^Overdue/);
    expect(await screen.findByText('Could not load preview data')).toBeInTheDocument();
    await add();
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('goes back to the reports without a report to add to, and when closed', async () => {
    mocks.reportId = null;
    const { user, add, pick } = open();
    await pick('Entity', 'Tasks');
    await pick('Metric', /^Overdue/);
    await add();
    expect(mocks.push).toHaveBeenLastCalledWith(base);
    mocks.push.mockClear();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(mocks.push).toHaveBeenLastCalledWith(base);
  });
});

describe('a chart with no data', () => {
  it('says there is none', async () => {
    mocks.getChartsData.mockResolvedValue({ success: true, data: {} });
    render(
      <I18nProvider initialLanguage="en">
        <QueryClientProvider client={new QueryClient()}>
          <WorkspaceBuilder />
        </QueryClientProvider>
      </I18nProvider>,
    );
    const user = userEvent.setup();
    await user.click(screen.getByLabelText('Entity'));
    await user.click(await screen.findByRole('menuitem', { name: 'Tasks' }));
    await user.click(screen.getByLabelText('Metric'));
    await user.click(await screen.findByRole('menuitem', { name: /^Overdue/ }));
    expect(await screen.findByText(/no data/i)).toBeInTheDocument();
  });
});

describe('the sample chart', () => {
  it('is a week in the reader\'s language, with losses for a negative chart', () => {
    expect(sampleChartPoints('bar-multiple', 'en').map((p) => p.label)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    expect(sampleChartPoints('pie-label', 'nl').map((p) => p.label)).toEqual(['ma', 'di', 'wo', 'do', 'vr']);
    expect(sampleChartPoints('bar-negative', 'en').some((p) => p.value < 0)).toBe(true);
  });
});
