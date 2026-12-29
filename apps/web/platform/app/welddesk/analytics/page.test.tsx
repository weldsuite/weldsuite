import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiError } from '@weldsuite/api-client';
import { I18nProvider } from '@weldsuite/i18n/provider';
import HelpdeskAnalyticsListPage from './page';

const mocks = vi.hoisted(() => ({ client: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: vi.fn() }));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: async () => mocks.client }) }));
vi.mock('@/components/entity-list', () => ({
  EmptyStateIllustration: () => null,
  EntityList: (props: {
    items: Array<{ id: string; title: string }>;
    onDeleteItem: (id: string) => void;
    onDuplicateItem: (item: { id: string }) => void;
  }) =>
    props.items.map((item) => (
      <div key={item.id}>
        <span>{item.title}</span>
        <button type="button" onClick={() => props.onDeleteItem(item.id)}>{`Delete ${item.id}`}</button>
        <button type="button" onClick={() => props.onDuplicateItem(item)}>{`Copy ${item.id}`}</button>
      </div>
    )),
}));

let reports: Array<{ id: string; title: string }>;

beforeEach(() => {
  vi.resetAllMocks();
  reports = [{ id: 'a', title: 'Weekly' }];
  mocks.client.get.mockImplementation(async () => ({ data: [...reports] }));
});

function open() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <I18nProvider initialLanguage="en">
        <HelpdeskAnalyticsListPage />
      </I18nProvider>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

it('can try again when the reports could not be loaded', async () => {
  mocks.client.get.mockRejectedValueOnce(new ApiError('Server error', 500));
  const user = open();
  await user.click(within(await screen.findByRole('alert')).getByRole('button'));
  expect(await screen.findByText('Weekly')).toBeInTheDocument();
});

it('lists a copy once it is made, and says so when it fails', async () => {
  const user = open();
  mocks.client.post.mockRejectedValueOnce(new ApiError('Server error', 500));
  await user.click(await screen.findByRole('button', { name: 'Copy a' }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to duplicate report'));
  mocks.client.post.mockImplementation(async () => {
    reports.push({ id: 'b', title: 'Weekly copy' });
    return { data: { id: 'b' } };
  });
  await user.click(screen.getByRole('button', { name: 'Copy a' }));
  await screen.findByText('Weekly copy');
});

it('drops a deleted report, and keeps it when deleting fails', async () => {
  const user = open();
  const confirm = async () => user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));
  mocks.client.delete.mockRejectedValueOnce(new ApiError('Forbidden', 403));
  await user.click(await screen.findByRole('button', { name: 'Delete a' }));
  await confirm();
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Your role does not let you')));
  mocks.client.delete.mockImplementation(async () => {
    reports = [];
    return { data: { id: 'a' } };
  });
  await confirm();
  await waitFor(() => expect(screen.queryByText('Weekly')).not.toBeInTheDocument());
});
