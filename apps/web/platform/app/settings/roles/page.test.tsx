import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';

const m = vi.hoisted(() => ({
  get: vi.fn(),
  remove: vi.fn(),
  push: vi.fn(),
  canManage: true,
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('sonner', () => ({ toast: m.toast }));
vi.mock('@/lib/router', () => ({
  useRouter: () => ({ push: m.push }),
  Link: ({ href, title, children }: { href: string; title?: string; children: ReactNode }) => (
    <a href={href} title={title}>
      {children}
    </a>
  ),
}));
vi.mock('@/lib/api/use-app-api', () => {
  const client = { get: m.get, delete: m.remove };
  const getClient = async () => client;
  return { useAppApiClient: () => ({ getClient }) };
});
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: () => m.canManage, isOwner: false }) }));
vi.mock('@/components/settings/create-role-dialog', () => ({ CreateRoleDialog: () => null }));

import RolesSettingsPage from './page';

const t = en.sweep.settings;
const ROLES = [
  { id: 'r_admin', name: 'Admin', description: 'stored text', isSystemRole: true, memberCount: 1 },
  { id: 'r_sales', name: 'Sales', description: 'Quotes and deals', isSystemRole: false, memberCount: 3 },
  { id: 'r_temp', name: 'Temps', description: null, isSystemRole: false, memberCount: 0 },
];

const renderPage = () =>
  render(
    <I18nProvider initialLanguage="en">
      <RolesSettingsPage />
    </I18nProvider>,
  );
const rowOf = async (name: string) => (await screen.findByRole('link', { name })).closest('tr') as HTMLElement;

beforeEach(() => {
  vi.clearAllMocks();
  m.canManage = true;
  m.get.mockResolvedValue({ data: ROLES });
  m.remove.mockResolvedValue(undefined);
});

describe('RolesSettingsPage', () => {
  it('describes a built-in role in our own words and a custom one in theirs', async () => {
    renderPage();
    const admin = within(await rowOf('Admin'));
    expect(admin.getByText(t.roles.systemDescriptions.admin)).toBeInTheDocument();
    expect(admin.queryByText('stored text')).toBeNull();
    expect(within(await rowOf('Sales')).getByText('Quotes and deals')).toBeInTheDocument();
    expect(within(await rowOf('Temps')).getByText('—')).toBeInTheDocument();
  });

  it('opens a role from anywhere in its row', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(within(await rowOf('Admin')).getByText('1'));
    expect(m.push).toHaveBeenCalledWith('/settings/roles/r_admin');
    await user.click(within(await rowOf('Sales')).getByText('3'));
    expect(m.push).toHaveBeenLastCalledWith('/settings/roles/r_sales');
  });

  it('searches in the names and descriptions as shown', async () => {
    const user = userEvent.setup();
    renderPage();
    await rowOf('Sales');
    if (!screen.queryByRole('textbox')) await user.click(screen.getByRole('button', { name: /search/i }));
    await user.type(screen.getByRole('textbox'), 'quotes');
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Admin' })).toBeNull());
    expect(screen.getByRole('link', { name: 'Sales' })).toBeInTheDocument();
    await user.type(screen.getByRole('textbox'), ' nothing like it');
    expect(await screen.findByText(t.roles.noneFound)).toBeInTheDocument();
  });

  it('deletes a custom role after confirming, and stays on the list', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(within(await rowOf('Sales')).getByRole('button', { name: en.common.actions.openMenu }));
    await user.click(await screen.findByRole('menuitem', { name: t.roles.delete }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: t.roles.delete }));
    await waitFor(() => expect(m.remove).toHaveBeenCalledWith('/roles/r_sales'));
    await waitFor(() => expect(m.toast.success).toHaveBeenCalledWith(t.roles.deleted));
    expect(m.push).not.toHaveBeenCalled();
  });

  it('offers a retry when the roles cannot be loaded', async () => {
    m.get.mockRejectedValueOnce(new Error('offline'));
    const user = userEvent.setup();
    renderPage();
    await user.click(within(await screen.findByRole('alert')).getByRole('button'));
    expect(await rowOf('Sales')).toBeInTheDocument();
  });

  it('has no create button or menu on custom roles for who may only look', async () => {
    m.canManage = false;
    renderPage();
    const sales = within(await rowOf('Sales'));
    expect(sales.queryByRole('button')).toBeNull();
    expect(screen.queryByTestId('settings-roles-create-btn')).toBeNull();
  });
});
