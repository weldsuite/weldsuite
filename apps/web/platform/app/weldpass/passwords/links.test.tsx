/**
 * The password manager's links: the list lives at `/weldpass`, vaults at
 * `/weldpass/vaults[/{vaultId}]` and the health report at `/weldpass/health`.
 * Each page's breadcrumbs, row clicks and buttons must point there, not at the
 * old `/weldpass/passwords/…` paths, and a row opens its item on the page it
 * was clicked on.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';

const navigate = vi.fn();
const breadcrumbs = vi.fn();
let search: Record<string, string | undefined> = {};

vi.mock('@tanstack/react-router', () => ({
  useRouter: () => ({}),
  useNavigate: () => navigate,
  useSearch: () => search,
  Navigate: ({ to }: { to: string }) => <div data-testid="navigate">{to}</div>,
  Link: ({ to, children, ...rest }: { to: string; children?: ReactNode }) => (
    <a data-to={to} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock('@weldsuite/i18n/client', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('@weldsuite/permissions/react', () => ({
  usePermissions: () => ({ can: () => true, isLoading: false }),
}));

vi.mock('@/lib/auth', () => ({ useUser: () => ({ user: { id: 'usr_1' } }) }));

vi.mock('../components/page-kit', () => ({
  emptyIcon: () => null,
  usePassBreadcrumbs: (...segments: unknown[]) => breadcrumbs(segments.filter(Boolean)),
}));

// Every row is a button that opens it, followed by its cells.
vi.mock('@/components/panel-entity-list', () => ({
  PanelEntityList: ({
    items,
    columns,
    onRowClick,
    leftActionButtons,
    actionButtons,
  }: {
    items: { id: string }[];
    columns: { id: string; render: (item: { id: string }) => ReactNode }[];
    onRowClick?: (item: { id: string }) => void;
    leftActionButtons?: ReactNode;
    actionButtons?: ReactNode;
  }) => (
    <div>
      {leftActionButtons}
      {actionButtons}
      {items.map((item) => (
        <div key={item.id} data-testid={`row ${item.id}`}>
          <button type="button" onClick={() => onRowClick?.(item)}>
            {`open ${item.id}`}
          </button>
          {columns.map((column) => (
            <span key={column.id} data-testid={`${column.id} ${item.id}`}>
              {column.render(item)}
            </span>
          ))}
        </div>
      ))}
    </div>
  ),
}));

const vault = {
  id: 'pvt_1',
  name: 'Engineering',
  kind: 'shared',
  role: 'editor',
  description: null,
  memberCount: 2,
  itemCount: 1,
  updatedAt: '2026-11-01T00:00:00.000Z',
};
const item = {
  id: 'pit_1',
  vaultId: 'pvt_1',
  type: 'login',
  title: 'GitHub',
  host: 'github.com',
  hasTotp: false,
  updatedAt: '2026-11-01T00:00:00.000Z',
};
let vaults: (typeof vault)[] = [vault];

vi.mock('@/hooks/queries/use-weldpass-passwords-queries', () => ({
  useWeldPassVaults: () => ({ data: vaults, isLoading: false, isSuccess: true, error: null }),
  useWeldPassItems: () => ({ data: [item], isLoading: false, isSuccess: true, error: null }),
  useWeldPassTemplates: () => ({ data: [], isLoading: false, isSuccess: true, error: null }),
  useWeldPassHealth: () => ({
    data: { checked: 1, items: [{ ...item, issues: ['weak'], reuseCount: 0, passwordChangedAt: null }] },
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  }),
}));

vi.mock('@/components/outside-eu/outside-eu-notice', () => ({ OutsideEuNotice: () => null }));

vi.mock('./components/import-dialog', () => ({ ImportDialog: () => null }));
vi.mock('./components/item-detail-dialog', () => ({
  ItemDetailDialog: ({ item, onClose }: { item: { id: string }; onClose: () => void }) => (
    <button type="button" data-testid="item-detail" onClick={onClose}>
      {item.id}
    </button>
  ),
}));
vi.mock('./components/item-form-dialog', () => ({ ItemFormDialog: () => null }));
vi.mock('./components/move-item-dialog', () => ({ MoveItemDialog: () => null }));
vi.mock('./components/create-vault-dialog', () => ({ CreateVaultDialog: () => null }));
vi.mock('./components/vault-settings-dialog', () => ({ VaultSettingsDialog: () => null }));

import { PasswordsList } from './components/passwords-list';
import WeldPassPasswordHealthPage from './health/page';
import WeldPassVaultsPage from './vaults/page';

beforeEach(() => {
  search = {};
  vaults = [vault];
});

afterEach(() => {
  cleanup();
  navigate.mockClear();
  breadcrumbs.mockClear();
});

/** The last trail a page set, as `label → href` pairs. */
function lastTrail() {
  const segments = breadcrumbs.mock.lastCall?.[0] as { label: string; href?: string }[];
  return segments.map((segment) => [segment.label, segment.href]);
}

describe('the password list (/weldpass)', () => {
  it('keeps the opened item and the vault filter on /weldpass', () => {
    render(<PasswordsList />);
    expect(lastTrail()).toEqual([['weldpass.passwords.title', undefined]]);

    fireEvent.click(screen.getByText('open pit_1'));
    const call = navigate.mock.lastCall?.[0] as { to: string; search: (prev: object) => object };
    expect(call.to).toBe('/weldpass');
    expect(call.search({ vault: 'pvt_1' })).toEqual({ vault: 'pvt_1', item: 'pit_1' });
  });

  it('closes the opened item back to the list', () => {
    search = { item: 'pit_1' };
    render(<PasswordsList />);

    fireEvent.click(screen.getByTestId('item-detail'));
    const call = navigate.mock.lastCall?.[0] as { to: string; search: (prev: object) => object };
    expect(call.to).toBe('/weldpass');
    expect(call.search({ item: 'pit_1' })).toEqual({ item: undefined });
  });
});

describe('the inside of a vault (/weldpass/vaults/{vaultId})', () => {
  it('links back to the vaults and the password list', () => {
    render(<PasswordsList vaultId="pvt_1" />);
    expect(lastTrail()).toEqual([
      ['weldpass.passwords.title', '/weldpass'],
      ['weldpass.passwords.vaults.title', '/weldpass/vaults'],
      ['Engineering', undefined],
    ]);
    expect(screen.getByLabelText('common.actions.back').getAttribute('data-to')).toBe('/weldpass/vaults');

    fireEvent.click(screen.getByText('open pit_1'));
    expect(navigate.mock.lastCall?.[0]).toMatchObject({
      to: '/weldpass/vaults/$vaultId',
      params: { vaultId: 'pvt_1' },
    });
  });

  it('goes back to the vaults when the vault is gone', () => {
    vaults = [];
    render(<PasswordsList vaultId="pvt_1" />);
    expect(screen.getByTestId('navigate').textContent).toBe('/weldpass/vaults');
  });
});

describe('the vaults page (/weldpass/vaults)', () => {
  it('opens a vault at /weldpass/vaults/{vaultId}', () => {
    render(<WeldPassVaultsPage />);
    expect(lastTrail()).toEqual([
      ['weldpass.passwords.title', '/weldpass'],
      ['weldpass.passwords.vaults.title', undefined],
    ]);

    fireEvent.click(screen.getByText('open pvt_1'));
    expect(navigate).toHaveBeenCalledWith({
      to: '/weldpass/vaults/$vaultId',
      params: { vaultId: 'pvt_1' },
    });
  });
});

describe('the health report (/weldpass/health)', () => {
  it('opens an item on the report itself, not on the password list', () => {
    render(<WeldPassPasswordHealthPage />);
    expect(lastTrail()).toEqual([
      ['weldpass.passwords.title', '/weldpass'],
      ['weldpass.passwords.health.title', undefined],
    ]);
    expect(screen.getByText('weldpass.passwords.health.goToPasswords').getAttribute('data-to')).toBe(
      '/weldpass',
    );

    expect(screen.getByTestId('vault pit_1').textContent).toBe('Engineering');
    expect(screen.queryByTestId('item-detail')).toBeNull();
    fireEvent.click(screen.getByText('open pit_1'));
    expect(navigate).toHaveBeenCalledWith({
      to: '/weldpass/health',
      search: { item: 'pit_1' },
      replace: false,
    });
  });

  it('shows the opened item and closes it back to the report', () => {
    search = { item: 'pit_1' };
    render(<WeldPassPasswordHealthPage />);

    fireEvent.click(screen.getByTestId('item-detail'));
    expect(navigate).toHaveBeenCalledWith({ to: '/weldpass/health', search: {}, replace: true });
  });

  it('names a personal vault by its label, and a vault it cannot see by a dash', () => {
    vaults = [{ ...vault, kind: 'personal' }];
    render(<WeldPassPasswordHealthPage />);
    expect(screen.getByTestId('vault pit_1').textContent).toBe('weldpass.passwords.vaults.personal');
    cleanup();

    vaults = [];
    render(<WeldPassPasswordHealthPage />);
    expect(screen.getByTestId('vault pit_1').textContent).toBe('—');
  });

  it('drops an ?item= the caller cannot see', () => {
    search = { item: 'pit_gone' };
    render(<WeldPassPasswordHealthPage />);

    expect(screen.queryByTestId('item-detail')).toBeNull();
    expect(navigate).toHaveBeenCalledWith({ to: '/weldpass/health', search: {}, replace: true });
  });
});
