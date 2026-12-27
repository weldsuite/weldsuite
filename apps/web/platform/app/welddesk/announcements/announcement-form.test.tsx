import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { AnnouncementForm } from './announcement-form';

const mocks = vi.hoisted(() => ({
  guarded: false,
  /** Whether the page was still held when the router was told to move on. */
  guardedOnPush: null as boolean | null,
  create: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => true }));
vi.mock('@/lib/router', () => ({
  useRouter: () => ({
    push: () => {
      mocks.guardedOnPush = mocks.guarded;
    },
  }),
}));
vi.mock('@/components/shared/unsaved-changes-guard', () => ({
  UnsavedChangesGuard: ({ dirty }: { dirty: boolean }) => {
    mocks.guarded = dirty;
    return null;
  },
}));
vi.mock('@/app/welddesk/components/company-multi-picker', () => ({ CompanyMultiPicker: () => null }));
vi.mock('@/hooks/queries/use-desk-knowledge-queries', () => ({
  useCreateDeskAnnouncement: () => ({ isPending: false, mutateAsync: mocks.create }),
  useUpdateDeskAnnouncement: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useDeleteDeskAnnouncement: () => ({ isPending: false, mutateAsync: vi.fn() }),
}));

beforeEach(() => {
  mocks.guardedOnPush = null;
  mocks.create.mockReset();
});

async function write() {
  render(
    <I18nProvider initialLanguage="en">
      <AnnouncementForm />
    </I18nProvider>,
  );
  const user = userEvent.setup();
  expect(mocks.guarded).toBe(false);
  await user.type(document.querySelector('#title')!, 'Maintenance');
  await user.type(document.querySelector('#content')!, 'Tonight at ten');
  return user;
}

const submit = () => document.querySelector<HTMLButtonElement>('button[type="submit"]')!;

it('asks before leaving with an announcement that is not saved', async () => {
  const user = await write();
  expect(mocks.guarded).toBe(true);
  expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
  mocks.create.mockRejectedValue(new Error('offline'));
  await user.click(submit());
  await screen.findByRole('alert');
  expect(mocks.guarded).toBe(true);
});

it('leaves without asking once it is saved', async () => {
  const user = await write();
  mocks.create.mockResolvedValue({});
  await user.click(submit());
  await waitFor(() => expect(mocks.guardedOnPush).toBe(false));
});
