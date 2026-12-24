import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { ApiError } from '@weldsuite/api-client';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { ReportViewClient, type AnalyticsChart, type AnalyticsReport } from './report-view-client';

const mocks = vi.hoisted(() => ({
  denied: new Set<string>(),
  data: { data: {} as object, isLoading: false, isPlaceholderData: false, isError: false },
  refetch: vi.fn(),
  save: vi.fn(),
  duplicate: vi.fn(),
  remove: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: vi.fn() }));
vi.mock('@/lib/router', () => ({ Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: (permission: string) => !mocks.denied.has(permission) }));
vi.mock('@/hooks/queries/use-projects-queries', () => ({
  useProjectAnalyticsChartsData: () => ({ ...mocks.data, refetch: mocks.refetch }),
  useUpdateProjectAnalyticsChartLayouts: () => ({ isPending: false, mutateAsync: mocks.save }),
  useDuplicateProjectAnalyticsChart: () => ({ mutateAsync: mocks.duplicate }),
  useDeleteProjectAnalyticsChart: () => ({ mutateAsync: mocks.remove }),
}));
// The chart itself is a library drawing: what it is given is what matters here.
vi.mock('../../_components/analytics-chart', () => ({
  AnalyticsChartView: ({ chartType, points, animated }: { chartType: string; points: unknown[]; animated: boolean }) => (
    <div>{`${chartType} ${points.length} ${animated ? 'animated' : 'still'}`}</div>
  ),
}));

const report = { id: 'rep', title: 'Weekly', description: 'What we did' } as AnalyticsReport;
const chart = (id: string, title: string) => ({ id, title, chartType: 'bar-chart', entity: 'tasks', metric: 'total_tasks' }) as AnalyticsChart;
const charts = [{ ...chart('a', 'Hours'), description: 'Per day' }, chart('b', 'Tasks')];
const stored = (x: number, w: number) => ({ x, y: 0, w, h: 6, minW: 4, minH: 6 });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.denied.clear();
  mocks.data = { data: { a: [{ label: 'Mon', value: 1 }], b: [] }, isLoading: false, isPlaceholderData: false, isError: false };
  mocks.save.mockResolvedValue({ data: { updated: 2 } });
  mocks.duplicate.mockResolvedValue({ data: { id: 'copy' } });
  mocks.remove.mockResolvedValue(undefined);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('CSS', { escape: (value: string) => value });
});

function open(shown = charts) {
  const page = (list: AnalyticsChart[]) => (
    <I18nProvider initialLanguage="en">
      <ReportViewClient report={report} charts={list} />
    </I18nProvider>
  );
  const { rerender } = render(page(shown));
  const user = userEvent.setup();
  const click = (name: string) => user.click(screen.getByRole('button', { name }));
  return {
    click,
    show: (list: AnalyticsChart[]) => rerender(page(list)),
    pick: async (title: string, action: string) => {
      await click(`Move or resize ${title}`);
      await user.click(await screen.findByRole('menuitem', { name: action }));
    },
  };
}

const button = (name: string) => screen.queryByRole('button', { name });

describe('a report', () => {
  it('shows its charts, and says which have no data', () => {
    open();
    expect(screen.getByText('What we did')).toBeInTheDocument();
    expect(screen.getByText('Per day')).toBeInTheDocument();
    expect(screen.getByText('bar-chart 1 animated')).toBeInTheDocument();
    expect(screen.getByText('No data available')).toBeInTheDocument();
    expect(button('Move or resize Hours')).not.toBeInTheDocument();
  });

  it('saves a new layout', async () => {
    const { click, pick } = open();
    await click('Edit Layout');
    expect(screen.getByText('bar-chart 1 still')).toBeInTheDocument();
    expect(button('Save Layout')).toBeDisabled();
    await pick('Hours', 'Wider');
    expect(screen.getByRole('status')).toHaveTextContent('Hours: Wider');
    await click('Save Layout');
    expect(mocks.save).toHaveBeenCalledWith({
      reportId: 'rep',
      layouts: [{ chartId: 'a', layout: stored(0, 8) }, { chartId: 'b', layout: stored(8, 4) }],
    });
    await waitFor(() => expect(button('Edit Layout')).toBeInTheDocument());
  });

  it('drops the changes on Cancel', async () => {
    const { click, pick } = open();
    await click('Edit Layout');
    await pick('Hours', 'Wider');
    await click('Cancel');
    await click('Edit Layout');
    expect(button('Save Layout')).toBeDisabled();
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('keeps the changes when saving fails, and shows why someone may not', async () => {
    const { click, pick } = open();
    await click('Edit Layout');
    await pick('Hours', 'Wider');
    mocks.save.mockRejectedValueOnce(new ApiError('Only the report owner can', 403));
    await click('Save Layout');
    expect(toast.error).toHaveBeenLastCalledWith('Only the report owner can');
    mocks.save.mockRejectedValueOnce(new Error('offline'));
    await click('Save Layout');
    expect(toast.error).toHaveBeenLastCalledWith(expect.not.stringContaining('offline'));
    expect(button('Save Layout')).toBeEnabled();
  });

  it('puts a copy right after its chart', async () => {
    const { click, pick, show } = open();
    await click('Edit Layout');
    await pick('Hours', 'Duplicate Chart');
    expect(mocks.duplicate).toHaveBeenCalledWith({ reportId: 'rep', chartId: 'a' });
    show([...charts, chart('copy', 'Hours (Copy)')]);
    const order = [...document.querySelectorAll<HTMLElement>('[data-report-chart]')].map((place) => place.dataset.reportChart);
    expect(order).toEqual(['a', 'copy', 'b']);
    mocks.duplicate.mockRejectedValueOnce(new Error('no'));
    await pick('Tasks', 'Duplicate Chart');
    expect(toast.error).toHaveBeenCalledOnce();
  });

  it('deletes a chart once that is confirmed', async () => {
    const { click, pick } = open();
    await click('Edit Layout');
    await pick('Hours', 'Delete Chart');
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Hours');
    expect(mocks.remove).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect(mocks.remove).toHaveBeenCalledWith({ reportId: 'rep', chartId: 'a' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('status')).toHaveTextContent('Hours: Delete Chart');
  });

  it('says so when a chart could not be deleted', async () => {
    mocks.remove.mockRejectedValue(new Error('no'));
    const { click, pick } = open();
    await click('Edit Layout');
    await pick('Hours', 'Delete Chart');
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledOnce());
  });

  it('only offers what the person may do', async () => {
    mocks.denied.add('projects:create').add('projects:delete');
    const { click } = open();
    await click('Edit Layout');
    await click('Move or resize Hours');
    expect(await screen.findByRole('menuitem', { name: 'Wider' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Duplicate Chart' })).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Delete Chart' })).not.toBeInTheDocument();
  });

  it('cannot be edited without permission, or without charts', () => {
    mocks.denied.add('projects:update');
    open();
    expect(button('Edit Layout')).not.toBeInTheDocument();
    mocks.denied.clear();
    open([]);
    expect(button('Edit Layout')).not.toBeInTheDocument();
  });

  it('offers to try again when the data does not load', async () => {
    mocks.data = { ...mocks.data, isError: true };
    open([charts[0]!]);
    await userEvent.click(within(screen.getByRole('alert')).getByRole('button'));
    expect(mocks.refetch).toHaveBeenCalledOnce();
  });

  it('waits for the data of a chart that was just added', () => {
    mocks.data = { ...mocks.data, data: { a: [{ label: 'Mon', value: 1 }] }, isPlaceholderData: true };
    open();
    expect(screen.getByText('bar-chart 1 animated')).toBeInTheDocument();
    expect(screen.queryByText('No data available')).not.toBeInTheDocument();
  });
});
