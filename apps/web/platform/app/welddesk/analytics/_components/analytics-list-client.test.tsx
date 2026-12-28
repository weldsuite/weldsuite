import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiError } from '@weldsuite/api-client';
import { I18nProvider } from '@weldsuite/i18n/provider';
import type { AnalyticsReport } from '@/hooks/queries/use-helpdesk-queries';
import { AnalyticsListClient } from './analytics-list-client';

interface EntityListProps {
  createButton: { label: string; onClick: () => void };
  items: AnalyticsReport[];
  renderRow: (item: AnalyticsReport, handlers: object) => ReactNode;
}

const mocks = vi.hoisted(() => ({ push: vi.fn(), post: vi.fn() }));

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: vi.fn() }));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: async () => ({ post: mocks.post }) }) }));
vi.mock('@/components/entity-list', () => ({
  EmptyStateIllustration: () => null,
  EntityList: ({ createButton, items, renderRow }: EntityListProps) => (
    <>
      <button type="button" onClick={createButton.onClick}>
        {createButton.label}
      </button>
      {items.map((item) => renderRow(item, {}))}
    </>
  ),
}));

beforeEach(() => vi.resetAllMocks());

function show(reports: AnalyticsReport[] = []) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider initialLanguage="en">
        <AnalyticsListClient reports={reports} />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

async function create() {
  show();
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'New Report' }));
  await user.type(screen.getByLabelText('Title'), 'Weekly');
  await user.click(screen.getByRole('button', { name: 'Create Report' }));
}

it('opens the report it created', async () => {
  mocks.post.mockResolvedValue({ data: { id: 'rep_new' } });
  await create();
  await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/welddesk/reports/custom/rep_new'));
});

it.each([
  [500, 'Failed to create report'],
  [403, 'Your role does not let you change reports. Ask a workspace admin.'],
])('keeps the dialog and says why when creating fails with %i', async (status, message) => {
  mocks.post.mockRejectedValue(new ApiError('No', status));
  await create();
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message));
  expect(screen.getByLabelText('Title')).toHaveValue('Weekly');
  expect(mocks.push).not.toHaveBeenCalled();
});

it('puts the details of a report under its name for a phone', () => {
  const report = { id: 'rep_1', title: 'Weekly', description: 'Every Monday', chartCount: 3, createdAt: '2026-12-01T12:00:00.000Z', updatedAt: '2026-12-24T12:00:00.000Z' };
  show([report as unknown as AnalyticsReport]);
  expect(screen.getByText('3 charts · Dec 24, 2026')).toBeInTheDocument();
  expect(screen.getAllByText('Every Monday')).toHaveLength(2);
});
