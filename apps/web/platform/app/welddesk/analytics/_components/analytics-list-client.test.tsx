import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiError } from '@weldsuite/api-client';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { AnalyticsListClient } from './analytics-list-client';

const mocks = vi.hoisted(() => ({ push: vi.fn(), post: vi.fn() }));

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: vi.fn() }));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: async () => ({ post: mocks.post }) }) }));
vi.mock('@/components/entity-list', () => ({
  EmptyStateIllustration: () => null,
  EntityList: ({ createButton }: { createButton: { label: string; onClick: () => void } }) => (
    <button type="button" onClick={createButton.onClick}>
      {createButton.label}
    </button>
  ),
}));

beforeEach(() => vi.resetAllMocks());

async function create() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider initialLanguage="en">
        <AnalyticsListClient reports={[]} />
      </I18nProvider>
    </QueryClientProvider>,
  );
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
