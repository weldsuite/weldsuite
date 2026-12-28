import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';
import WeldConnectDashboard from './page';

const server = vi.hoisted(() => ({
  state: 'ready' as 'ready' | 'loading' | 'error',
  stats: undefined as object | undefined,
  trends: undefined as object[] | undefined,
  recent: undefined as object[] | undefined,
  refetch: vi.fn(),
  period: '',
}));

vi.mock('@/hooks/queries/use-automation-queries', async (original) => {
  const answer = (data: unknown) => ({ isLoading: server.state === 'loading', isError: server.state === 'error', data: server.state === 'ready' ? { data } : undefined, refetch: server.refetch });
  return {
    ...(await original<object>()),
    useWorkflowStats: () => answer(server.stats),
    useExecutionTrends: (period: string) => {
      server.period = period;
      return answer(server.trends && { trends: server.trends });
    },
    useRecentExecutions: () => answer(server.recent),
  };
});
vi.mock('@/lib/router', async (original) => ({
  ...(await original<object>()),
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('@weldsuite/ui/components/comparison-chart', () => ({
  ComparisonChart: ({ points, label, formatTick, formatPeriod }: { points: { month: string; value: number }[]; label: string; formatTick: (d: string) => string; formatPeriod: (d: string) => string }) => (
    <div data-testid="chart" data-label={label} data-first={formatTick(points[0]!.month)} data-period={formatPeriod(points[0]!.month)}>
      {points.map((p) => p.value).join(' ')}
    </div>
  ),
}));

const day = (back: number) => {
  const d = new Date();
  d.setDate(d.getDate() - back);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(server, {
    state: 'ready',
    stats: { totalExecutions: 10, activeWorkflows: 2, totalWorkflows: 3, failedExecutions: 1, pendingExecutions: 4, successfulExecutions: 5 },
    trends: [
      { date: day(1), total: 6, success: 5, failure: 1 },
      { date: day(3), total: 4, success: 4, failure: 0 },
    ],
    recent: [
      { id: 'exe_1', workflowId: 'wfl_1', workflowName: 'Welcome mail', status: 'failed', error: { message: 'No address' }, triggerType: 'schedule', startedAt: new Date().toISOString(), createdAt: new Date().toISOString() },
      { id: 'exe_2', workflowId: 'wfl_2', status: 'running', startedAt: new Date(Date.now() - 65_000).toISOString(), createdAt: new Date().toISOString() },
      { id: 'exe_3', workflowId: 'wfl_3', workflowName: 'Queued one', status: 'pending', createdAt: new Date().toISOString() },
    ],
  });
});

const show = () => render(<I18nProvider initialLanguage="en"><WeldConnectDashboard /></I18nProvider>);

describe('the WeldConnect dashboard', () => {
  it('counts the runs of the period, day by day, by what is picked', async () => {
    const user = userEvent.setup();
    show();
    expect(server.period).toBe('week');
    expect(screen.getByTestId('chart')).toHaveTextContent('0 0 0 4 0 6 0');
    expect(screen.getAllByText('10').length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: /total/i }));
    await user.click(await screen.findByRole('menuitemradio', { name: 'Failed' }));
    expect(screen.getByTestId('chart')).toHaveTextContent('0 0 0 0 0 1 0');
  });

  it('looks at another period', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('button', { name: 'Period: Last 7 days' }));
    await user.click(await screen.findByRole('menuitemradio', { name: 'Last 12 months' }));
    expect(server.period).toBe('year');
    expect(screen.getByTestId('chart').dataset.first).toMatch(/^\w{3} \d{4}$/);
  });

  it('has the figures with their share, each leading to its list', () => {
    show();
    expect(screen.getByRole('link', { name: /failed/i })).toHaveAttribute('href', '/weldconnect/executions?status=failed');
    expect(screen.getByText(/10%/)).toBeInTheDocument();
    expect(screen.getByText(/50%/)).toBeInTheDocument();
  });

  it('lists the latest runs: why one failed, and how long another takes', () => {
    show();
    expect(screen.getByText('Welcome mail')).toBeInTheDocument();
    expect(screen.getByText('No address')).toBeInTheDocument();
    expect(screen.getByText(/1m/)).toBeInTheDocument();
  });

  it('is all zeroes before the first run', () => {
    Object.assign(server, { stats: undefined, trends: undefined, recent: undefined });
    show();
    expect(screen.getByTestId('chart')).toHaveTextContent('0 0 0 0 0 0 0');
  });

  it('waits, and can be tried again', async () => {
    server.state = 'loading';
    const { unmount } = show();
    expect(screen.queryByTestId('chart')).not.toBeInTheDocument();
    unmount();
    server.state = 'error';
    show();
    await userEvent.click(screen.getByRole('button'));
    expect(server.refetch).toHaveBeenCalledTimes(3);
  });
});
