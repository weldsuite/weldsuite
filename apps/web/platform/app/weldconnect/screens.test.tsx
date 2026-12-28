import type { ComponentProps, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@weldsuite/i18n/provider';

const state = vi.hoisted(() => ({ update: vi.fn(), setStatus: vi.fn(), toastError: vi.fn() }));
vi.mock('sonner', () => ({ toast: { error: state.toastError, success: vi.fn() } }));
vi.mock('@/lib/router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/router')>()),
  Link: ({ children, href }: { children: ReactNode; href: string }) => <a href={href}>{children}</a>,
  useParams: () => ({ id: 'wf_1' }),
  usePathname: () => '/weldconnect/workflows/wf_1/settings',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: () => {} }));
vi.mock('./workflows/components/save-as-template-button', () => ({ SaveAsTemplateButton: () => null }));
vi.mock('@/hooks/use-create-intent', () => ({ useCreateIntent: () => {} }));
vi.mock('@/hooks/use-workflow-editor-data', () => ({
  useWorkflowDetail: () => ({ data: { id: 'wf_1', name: 'Onboarding', status: 'draft', settings: {} }, isLoading: false, isError: false, refetch: vi.fn() }),
}));
vi.mock('@/hooks/queries/use-automation-queries', async (importOriginal) => {
  const mutation = () => ({ mutate: vi.fn(), mutateAsync: state.update, isPending: false });
  return {
    ...(await importOriginal<typeof import('@/hooks/queries/use-automation-queries')>()),
    useCreateWorkflow: mutation, useUpdateWorkflow: mutation, useDeleteWorkflow: mutation,
    useDuplicateWorkflow: mutation, useUpdateWorkflowStatus: () => ({ ...mutation(), mutate: state.setStatus }), useDeleteWebhook: mutation,
  };
});
vi.mock('@/components/entity-list', () => ({
  EmptyStateIllustration: () => null,
  EntityList: ({ items, headerColumns, renderRow }: {
    items: { id: string }[];
    headerColumns: { id: string; width: string }[];
    renderRow: (item: unknown, selected: boolean, onSelect: () => void) => ReactNode;
  }) => (
    <>
      {headerColumns.map((column) => <span key={column.id} data-testid={`head-${column.id}`} className={column.width} />)}
      {items.map((item) => <div key={item.id} data-testid="row">{renderRow(item, false, () => {})}</div>)}
    </>
  ),
}));

import { ApiError } from '@weldsuite/api-client';
import { AnalyticsDashboardClient } from './analytics/analytics-dashboard-client';
import { WebhooksClient, type WebhookView } from './webhooks/webhooks-client';
import { WorkflowsClient } from './workflows/components/workflows-client';
import WorkflowSettingsPage from './workflows/[id]/settings/page';

function mount(children: ReactNode) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider initialLanguage="en">{children}</I18nProvider>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

beforeEach(() => {
  vi.clearAllMocks();
  state.update.mockResolvedValue({});
});

/** The columns a phone does not show, in the header and in the row under it. */
function phoneHides(id: string, text: string) {
  expect(screen.getByTestId(`head-${id}`)).toHaveClass('max-md:hidden');
  expect(screen.getByText(text).closest('.max-md\\:hidden')).not.toBeNull();
}

describe('WeldConnect on a phone', () => {
  it('keeps the name and status of a webhook', () => {
    const webhook: Partial<WebhookView> = {
      id: 'wh_1', name: 'Orders', isEnabled: true, isManaged: true, workflowId: 'wf_1', workflowName: 'Orders', workflowStatus: 'active',
      createdAt: '2026-12-01T00:00:00Z', url: '/hook', externalUrl: 'https://example.com/hook', totalCalls: 7,
    };
    mount(<WebhooksClient webhooks={[webhook as WebhookView]} />);
    phoneHides('calls', '7');
    expect(screen.getByTestId('head-status')).not.toHaveClass('max-md:hidden');
  });

  it('keeps the name and status of a workflow', () => {
    type Props = ComponentProps<typeof WorkflowsClient>;
    const workflow = { id: 'wf_1', name: 'Onboarding', status: 'active', triggerType: 'webhook', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' };
    mount(<WorkflowsClient {...({ initialWorkflows: [workflow], workflows: [workflow] } as unknown as Props)} />);
    phoneHides('trigger', 'Webhook');
    expect(screen.getByTestId('head-status')).not.toHaveClass('max-md:hidden');
  });
});

describe('Switching a workflow on', () => {
  it.each([
    [new ApiError('Full', 403, { error: { code: 'PLAN_LIMIT_REACHED', message: 'Your plan is full.' } }), 'Your plan is full.'],
    [new ApiError('Broken', 500), 'Failed to activate workflow'],
  ])('says why it failed (%s)', async (error, message) => {
    type Props = ComponentProps<typeof WorkflowsClient>;
    state.setStatus.mockImplementation((_input: unknown, options: { onError: (err: unknown) => void }) => options.onError(error));
    const workflow = { id: 'wf_1', name: 'Onboarding', status: 'draft', triggerType: 'webhook', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' };
    const user = mount(<WorkflowsClient {...({ initialWorkflows: [workflow], workflows: [workflow] } as unknown as Props)} />);
    await user.click(screen.getByRole('button', { name: 'Open menu' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Activate' }));
    expect(state.toastError).toHaveBeenCalledWith(message);
  });
});

describe('WeldConnect settings', () => {
  it('has the tabs of the editor and saves', async () => {
    const user = mount(<WorkflowSettingsPage />);
    expect(screen.getByRole('link', { name: 'Editor' })).toHaveAttribute('href', '/weldconnect/workflows/wf_1/edit');
    expect(screen.getByRole('link', { name: 'Executions' })).toHaveAttribute('href', '/weldconnect/workflows/wf_1/edit?panel=runs');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(state.update).toHaveBeenCalled());
  });
});

describe('WeldConnect analytics', () => {
  it('shows without any runs', () => {
    mount(<AnalyticsDashboardClient stats={null} trends={null} trendPeriod="day" errorStats={null} performanceMetrics={null} slowExecutions={[]} />);
    expect(screen.getByRole('heading', { name: 'Analytics' })).toBeInTheDocument();
    expect(screen.getByText('No executions yet')).toBeInTheDocument();
    // Neither good nor bad news while there is nothing to count.
    expect(document.querySelector('.text-red-600, .text-green-600')).toBeNull();
  });

  it('writes big numbers and long runs so they can be read', () => {
    const stats = { totalExecutions: 5643, successfulExecutions: 5630, failedExecutions: 13, inProgressExecutions: 0 };
    mount(<AnalyticsDashboardClient stats={stats} trends={null} trendPeriod="day" errorStats={null} performanceMetrics={{ averageDuration: 900, minDuration: 100, maxDuration: 3_726_000 }} slowExecutions={[]} />);
    expect(screen.getByText('5,643')).toBeInTheDocument();
    expect(screen.getByText('5,630 successful executions')).toBeInTheDocument();
    expect(screen.getByText('99.8%')).toBeInTheDocument();
    expect(screen.getByText(/Max 1h 2m/)).toBeInTheDocument();
  });
});
