import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SidebarProvider } from '@weldsuite/ui/components/sidebar';
import { I18nProvider } from '@/lib/i18n/provider';

const state = vi.hoisted(() => ({
  pathname: '/weldmail/acc_1/inbox',
  replace: vi.fn(),
  update: vi.fn(),
  accounts: { data: { data: [{ id: 'acc_1', email: 'info@example.com' }] }, isLoading: false },
  labels: { data: { data: [{ id: 'lab_1', name: 'Invoices', messageCount: 0 }] } },
}));

vi.mock('@/lib/router', () => ({
  usePathname: () => state.pathname,
  useRouter: () => ({ push: vi.fn(), replace: state.replace }),
  Link: ({ href, children, ...rest }: React.ComponentProps<'a'>) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock('@/hooks/queries/use-mail-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/queries/use-mail-queries')>()),
  useMailAccounts: () => state.accounts,
  useMailLabels: () => state.labels,
}));
vi.mock('@/hooks/queries/use-settings-queries', () => ({
  useUserPreferences: () => ({ data: undefined }),
  useUpdateMailDefaultAccount: () => ({ mutate: vi.fn() }),
}));
vi.mock('@/lib/api/use-app-api', () => ({
  useAppApi: () => ({
    mailLabels: { update: state.update },
    mailMessages: { stats: () => Promise.resolve({ data: undefined }) },
  }),
}));
vi.mock('@/components/layout/sidebar-scope-switcher', () => ({ SidebarScopeSwitcher: () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { useMailSidebarItems } from './use-mail-sidebar-items';

function Sidebar() {
  const { menuGroups, dialogs } = useMailSidebarItems(true);
  return (
    <>
      {menuGroups.map((group) => (
        <div key={group.group}>{group.customContent}</div>
      ))}
      {dialogs}
    </>
  );
}

function open(pathname: string) {
  state.pathname = pathname;
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <I18nProvider>
        <SidebarProvider>
          <Sidebar />
        </SidebarProvider>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('the mailboxes under More', () => {
  it('stay hidden on the inbox', () => {
    open('/weldmail/acc_1/inbox');
    expect(screen.queryByRole('link', { name: 'Spam' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    expect(screen.getByRole('link', { name: 'Spam' })).toBeInTheDocument();
  });

  it('show by themselves when one of them is open, which stays when they are closed again', () => {
    open('/weldmail/acc_1/snoozed');
    expect(screen.getByRole('link', { name: 'Spam' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Less' }));
    expect(screen.queryByRole('link', { name: 'Spam' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Snoozed' })).toBeInTheDocument();
  });
});

describe('renaming a label', () => {
  async function rename(name: string) {
    state.update.mockResolvedValue({ data: { id: 'lab_1', name, messageCount: 0 } });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Label options' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Edit' }));
    const input = await screen.findByDisplayValue('Invoices');
    await user.clear(input);
    await user.type(input, `${name}{Enter}`);
    await waitFor(() => expect(state.update).toHaveBeenCalled());
  }

  it('moves the open label to its new address, with the mail that is open in it', async () => {
    open('/weldmail/acc_1/invoices/msg_1');
    await rename('Paid bills');
    await waitFor(() => expect(state.replace).toHaveBeenCalledWith('/weldmail/acc_1/paid%20bills/msg_1'));
  });

  it('leaves you where you are when another mailbox is open', async () => {
    open('/weldmail/acc_1/inbox');
    await rename('Paid bills');
    expect(state.replace).not.toHaveBeenCalled();
  });
});
