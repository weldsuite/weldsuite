/** A list that failed to load says so and can be tried again; it does not claim to be empty (TASK-917). */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentType } from 'react';
import { I18nProvider } from '@weldsuite/i18n/provider';

const api = vi.hoisted(() => {
  const refetch = vi.fn();
  const failed = { data: undefined, isLoading: false, isPending: false, isError: true, refetch };
  return {
    refetch,
    failed,
    fails: () => failed,
    loads: () => ({ ...failed, isError: false, data: { data: undefined } }),
    slow: { ...failed } as Record<string, unknown>,
  };
});

vi.mock('@/hooks/queries/use-automation-queries', () => ({
  useWorkflows: api.fails,
  useVariables: api.fails,
  useWebhooks: api.fails,
  useConnectDashboardStats: api.loads,
  useExecutionTrends: api.loads,
  usePerformanceMetrics: api.loads,
  useSlowExecutions: () => api.slow,
}));
vi.mock('@/hooks/queries/use-workflow-error-queries', () => ({ useWorkflowErrors: api.loads }));
vi.mock('@/hooks/queries/use-host-queries', () => ({ useDomains: api.fails }));
vi.mock('@/lib/router', () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock('./variables/use-variable-workflows', () => ({ useVariableWorkflows: api.fails }));
vi.mock('./workflows/components/workflows-client', () => ({ WorkflowsClient: () => 'list' }));
vi.mock('./variables/components/variables-client', () => ({ VariablesClient: () => 'list' }));
vi.mock('./webhooks/webhooks-client', () => ({ WebhooksClient: () => 'list' }));
vi.mock('./analytics/analytics-dashboard-client', () => ({ AnalyticsDashboardClient: () => 'list' }));
vi.mock('@/app/weldhost/domains/domains-client', () => ({ DomainsClient: () => 'list' }));

import WorkflowsPage from './workflows/page';
import VariablesPage from './variables/page';
import WebhooksPage from './webhooks/page';
import AnalyticsPage from './analytics/page';
import DomainsPage from '@/app/weldhost/domains/page';

const show = (Page: ComponentType) =>
  render(
    <I18nProvider initialLanguage="en">
      <Page />
    </I18nProvider>,
  );

beforeEach(() => {
  api.refetch.mockReset();
  api.slow = { ...api.failed };
});

describe('a page that failed to load', () => {
  it.each([
    ['workflows', WorkflowsPage],
    ['variables', VariablesPage],
    ['webhooks', WebhooksPage],
    ['analytics', AnalyticsPage],
    ['domains', DomainsPage],
  ])('%s: says so and tries again', async (_name, Page) => {
    const user = userEvent.setup();
    show(Page);
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('list')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button'));
    // Analytics asks only for the one of its five that failed.
    expect(api.refetch).toHaveBeenCalledTimes(1);
  });

  it('keeps what it had when only a refresh failed', () => {
    api.slow = { ...api.failed, data: { data: [] } };
    show(AnalyticsPage);
    expect(screen.getByText('list')).toBeInTheDocument();
  });
});
