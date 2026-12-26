/** How the deal panel ties "Create invoice", the Invoices tab and WeldBooks' send dialog together. */

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const env = vi.hoisted(() => ({
  can: {} as Record<string, boolean>,
  books: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (path: string) => path }));
vi.mock('@weldsuite/permissions/react', () => ({
  usePermissionsMaybe: () => ({ can: (key: string) => env.can[key] ?? false }),
  useCan: (key: string) => env.can[key] ?? false,
}));
vi.mock('@weldsuite/ui/components/entity-detail-view', () => ({
  EntityDetailView: ({ actions, tabs, children }: { actions: ReactNode; tabs: ReactNode; children: ReactNode }) => (
    <div>
      {actions}
      {tabs}
      <main>{children}</main>
    </div>
  ),
}));
vi.mock('@/components/object-panel', () => import('@/components/objects/_shared/object-panel-test-mock'));
vi.mock('@/app/weldsign/start/send-for-signature-item', () => ({ SendForSignatureItem: () => null }));
vi.mock('@/app/weldbooks/invoices/components/send-invoice-dialog', () => ({
  SendInvoiceDialog: (props: Record<string, unknown>) => (props.open ? <pre data-testid="send">{JSON.stringify(props)}</pre> : null),
}));
vi.mock('@/hooks/use-app-access', () => ({ useAppAccess: () => ({ isInstalled: true, isLoading: false }) }));
vi.mock('@/lib/edition', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/edition')>()),
  isAppOffered: () => true,
}));
vi.mock('@/hooks/use-current-entity-currency', () => ({
  useCurrentAccountingEntityRow: () => ({ entity: { id: 'ent_1' }, entities: [{ id: 'ent_1', name: 'Acme' }], isLoading: false }),
}));
vi.mock('@/lib/weldbooks/use-weldbooks-format', () => ({
  useWeldbooksFormat: () => ({ formatMoney: (value: unknown) => String(value), formatDate: (value: unknown) => String(value) }),
}));
vi.mock('@/lib/api/weldbooks-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/weldbooks-client')>()),
  weldbooksApi: env.books,
}));
vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({
    getClient: async () => ({
      get: async (path: string) =>
        /^\/opportunities\/opp_1$/.test(path) ? { data: { id: 'opp_1', name: 'Website', status: 'open' } } : { data: [] },
    }),
  }),
}));

import { panelOpen } from '@/components/objects/_shared/object-panel-test-mock';
import { polyfillRadixSelect, renderWithProviders } from '@/app/weldbooks/invoices/components/test-utils';
import { OpportunityPanel } from './opportunity-panel';

const INVOICES_TAB = 'platformShell.objectTabs.invoices';

const renderPanel = () => renderWithProviders(<OpportunityPanel id="opp_1" isOpen onClose={vi.fn()} initialTab="invoices" />);

describe('the invoices of a deal in its panel', () => {
  beforeEach(() => {
    polyfillRadixSelect();
    panelOpen.mockReset();
    env.can = { 'invoices:read': true, 'invoices:create': true, 'invoices:update': true };
    env.books.get.mockReset().mockResolvedValue({
      data: {
        contact: { id: 'c_1', name: 'Jansen Bouw', email: 'klant@example.test' },
        sources: [{ source: 'amount', subtotal: '100.00', currency: 'EUR' }],
        invoices: [],
      },
    });
    env.books.post.mockReset().mockResolvedValue({
      data: { id: 'inv_new', invoiceNumber: null, contactEmail: 'klant@example.test', entityId: 'ent_1' },
    });
  });

  it('opens the draft it made', async () => {
    renderPanel();
    await userEvent.click(await screen.findByRole('button', { name: 'Create invoice' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Create draft' }));
    await waitFor(() => expect(panelOpen).toHaveBeenCalledWith({ type: 'invoice', id: 'inv_new', stack: true }));
    expect(env.books.get).toHaveBeenCalledWith('/invoices/from-deal/opp_1');
    expect(env.books.post).toHaveBeenCalledWith('/invoices/from-deal/opp_1', { entityId: 'ent_1', source: 'amount' });
    expect(screen.queryByTestId('send')).not.toBeInTheDocument();
    // The tab is read again: the new draft belongs in it.
    await waitFor(() => expect(env.books.get.mock.calls.length).toBeGreaterThan(1));
  });

  it('goes on to the send dialog, from the actions menu', async () => {
    renderPanel();
    await screen.findByText('No invoices yet');
    const menu = screen.getAllByRole('button').find((button) => button.getAttribute('aria-haspopup') === 'menu');
    await userEvent.click(menu as HTMLElement);
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Create invoice' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Create and send' }));
    const sent = JSON.parse((await screen.findByTestId('send')).textContent ?? '{}');
    expect(sent).toMatchObject({ invoiceId: 'inv_new', contactEmail: 'klant@example.test', entityId: 'ent_1', isDraft: true });
    expect(panelOpen).not.toHaveBeenCalled();
  });

  it('has no Invoices tab for a member who may not read invoices', async () => {
    env.can = {};
    renderPanel();
    await screen.findByRole('tab', { name: 'platformShell.objectTabs.company' });
    expect(screen.queryByRole('tab', { name: INVOICES_TAB })).not.toBeInTheDocument();
    expect(env.books.get).not.toHaveBeenCalled();
  });
});
