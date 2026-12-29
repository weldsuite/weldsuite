import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { en } from '@weldsuite/i18n/locales/en';

const m = vi.hoisted(() => ({
  navigate: vi.fn(),
  get: vi.fn(),
  patch: vi.fn(),
  permissions: { create: true, update: true },
  jurisdictions: [] as unknown[],
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({}), useNavigate: () => m.navigate }));
vi.mock('sonner', () => ({ toast: m.toast }));
vi.mock('@weldsuite/permissions/react', () => ({
  useCan: (key: string) => (key === 'entities:create' ? m.permissions.create : m.permissions.update),
}));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: locale } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: locale }) };
});
vi.mock('@/hooks/queries/use-accounting-queries', () => ({
  useAccountingJurisdictions: () => ({ data: m.jurisdictions }),
}));
vi.mock('@/lib/api/weldbooks-client', () => ({
  weldbooksApi: { get: m.get, patch: m.patch },
}));

import { AccountingEntitiesTab } from './accounting-entities-tab';

const te = en.accounting.entities;
const ROW_MENU = 'Open row actions';

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'ent_1',
    name: 'Acme BV',
    legalName: 'Acme Holding B.V.',
    entityType: 'bv',
    jurisdictionCode: 'NL',
    baseCurrency: 'EUR',
    locale: 'nl-NL',
    isDefault: true,
    isActive: true,
    taxIdentifiers: { vatNumber: 'NL123B01', registrationNumber: '12345678' },
    jurisdictionSettings: null,
    ...overrides,
  };
}

function renderTab(ui: ReactNode = <AccountingEntitiesTab />) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  m.navigate.mockReset();
  m.get.mockReset();
  m.patch.mockReset();
  m.patch.mockResolvedValue({});
  m.get.mockResolvedValue({ data: [] });
  m.permissions = { create: true, update: true };
  m.jurisdictions = [];
  m.toast.success.mockReset();
  m.toast.error.mockReset();
});

describe('AccountingEntitiesTab', () => {
  it('keeps the headers and one line when there are no entities', async () => {
    renderTab();
    expect(await screen.findByText(te.noEntities2)).toBeInTheDocument();
    expect(screen.getByText(te.colJurisdiction)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: te.newEntity2 }));
    expect(m.navigate).toHaveBeenCalledWith({ to: '/settings/entities/add' });
  });

  it('hides the add button and the row menu without permission', async () => {
    m.permissions = { create: false, update: false };
    m.get.mockResolvedValue([row()]);
    renderTab();
    await screen.findByText('Acme BV');
    expect(screen.queryByRole('button', { name: te.newEntity2 })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: ROW_MENU })).not.toBeInTheDocument();
  });

  it('shows the error with a retry', async () => {
    m.get.mockRejectedValue(new Error('Server down'));
    renderTab();
    expect(await screen.findByText('Server down')).toBeInTheDocument();
    m.get.mockResolvedValue({ data: [row()] });
    fireEvent.click(screen.getByRole('button', { name: /retry|try again/i }));
    expect(await screen.findByText('Acme BV')).toBeInTheDocument();
  });

  it('renders name, chips, legal name, jurisdiction, type and tax ids', async () => {
    m.get.mockResolvedValue({ data: [row({ isActive: false })] });
    renderTab();
    expect(await screen.findByText('Acme BV')).toBeInTheDocument();
    expect(screen.getByText(te.badgeDefault)).toBeInTheDocument();
    expect(screen.getByText(te.badgeInactive)).toBeInTheDocument();
    expect(screen.getByText('Acme Holding B.V.')).toBeInTheDocument();
    expect(screen.getByText('NL · EUR')).toBeInTheDocument();
    expect(screen.getByText(/NL123B01/)).toBeInTheDocument();
    expect(screen.getByText(/12345678/)).toBeInTheDocument();
  });

  it('falls back to the upper-cased type and an empty tax cell', async () => {
    m.get.mockResolvedValue({
      data: [row({ entityType: 'foo', legalName: null, isDefault: false, taxIdentifiers: null })],
    });
    renderTab();
    expect(await screen.findByText('FOO')).toBeInTheDocument();
    expect(screen.queryByText(te.badgeDefault)).not.toBeInTheDocument();
  });

  it('filters by name or legal name', async () => {
    const user = userEvent.setup();
    m.get.mockResolvedValue({
      data: [row(), row({ id: 'ent_2', name: 'Beta', legalName: 'Beta Ltd' })],
    });
    renderTab();
    await screen.findByText('Acme BV');
    await user.click(screen.getByRole('button', { name: te.colName }));
    await user.type(screen.getByRole('textbox', { name: te.colName }), 'ltd');
    expect(screen.queryByText('Acme BV')).not.toBeInTheDocument();
    expect(screen.getByText('Beta')).toBeInTheDocument();
  });

  it('opens the entity on row click and from the Edit menu item', async () => {
    const user = userEvent.setup();
    m.get.mockResolvedValue({ data: [row()] });
    renderTab();
    await screen.findByText('Acme BV');
    fireEvent.click(screen.getByRole('button', { name: 'Acme BV' }));
    expect(m.navigate).toHaveBeenCalledWith({ to: '/settings/entities/$id/edit', params: { id: 'ent_1' } });
    m.navigate.mockReset();
    await user.click(screen.getByRole('button', { name: ROW_MENU }));
    await user.click(await screen.findByRole('menuitem', { name: te.editEntity }));
    expect(m.navigate).toHaveBeenCalledWith({ to: '/settings/entities/$id/edit', params: { id: 'ent_1' } });
  });

  describe('small business scheme column', () => {
    const jurisdiction = {
      code: 'nl',
      name: 'Netherlands',
      terminology: { tax: 'btw', taxId: 'vat_number', registrationId: 'company_number' },
      features: { smallBusinessScheme: true },
    };

    it('is left out when no jurisdiction has the scheme', async () => {
      m.get.mockResolvedValue({ data: [row()] });
      renderTab();
      await screen.findByText('Acme BV');
      expect(screen.queryByText(te.colKor)).not.toBeInTheDocument();
    });

    it('switches the scheme on with today as start date', async () => {
      m.jurisdictions = [jurisdiction];
      m.get.mockResolvedValue({ data: [row({ jurisdictionSettings: { other: 1 } })] });
      renderTab();
      const toggle = await screen.findByRole('switch', { name: te.colKor });
      expect(toggle).not.toBeChecked();
      fireEvent.click(toggle);
      await waitFor(() => expect(m.patch).toHaveBeenCalled());
      const [path, body] = m.patch.mock.calls[0] as [string, { jurisdictionSettings: { other: number; kor: { enabled: boolean; startDate?: string } } }];
      expect(path).toBe('/accounting-entities/ent_1');
      expect(body.jurisdictionSettings.other).toBe(1);
      expect(body.jurisdictionSettings.kor.enabled).toBe(true);
      expect(body.jurisdictionSettings.kor.startDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      await waitFor(() => expect(m.toast.success).toHaveBeenCalledWith(te.korToggleOn));
    });

    it('switches the scheme off', async () => {
      m.jurisdictions = [jurisdiction];
      m.get.mockResolvedValue({ data: [row({ jurisdictionSettings: { kor: { enabled: true, startDate: '2026-01-01' } } })] });
      renderTab();
      const toggle = await screen.findByRole('switch', { name: te.colKor });
      expect(toggle).toBeChecked();
      fireEvent.click(toggle);
      await waitFor(() => expect(m.toast.success).toHaveBeenCalledWith(te.korToggleOff));
      // The period it was on for stays: only the end date is set.
      expect(m.patch.mock.calls[0][1]).toEqual({
        jurisdictionSettings: { kor: { enabled: true, startDate: '2026-01-01', endDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) } },
      });
    });

    it('reports a failed update', async () => {
      m.jurisdictions = [jurisdiction];
      m.patch.mockRejectedValue(new Error('x'));
      m.get.mockResolvedValue({ data: [row()] });
      renderTab();
      fireEvent.click(await screen.findByRole('switch', { name: te.colKor }));
      await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith(te.korUpdateFailed));
    });

    it('disables the switch without update permission', async () => {
      m.permissions = { create: true, update: false };
      m.jurisdictions = [jurisdiction];
      m.get.mockResolvedValue({ data: [row()] });
      renderTab();
      expect(await screen.findByRole('switch', { name: te.colKor })).toBeDisabled();
    });
  });
});
