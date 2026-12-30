import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PeppolState } from '@/lib/api/domains/weldbooks-peppol';
import { setRuntimeConfig } from '@/lib/runtime-config';

const env = vi.hoisted(() => ({
  canEdit: true,
  toast: { success: vi.fn(), error: vi.fn() },
  api: {
    get: vi.fn(),
    register: vi.fn(),
    leave: vi.fn(),
    updateSettings: vi.fn(),
    checkInbox: vi.fn(),
  },
}));

vi.mock('sonner', () => ({ toast: env.toast }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => env.canEdit }));
vi.mock('@tanstack/react-router', async () => {
  const { RouteLink } = await import('@/app/weldbooks/invoices/components/test-utils');
  return { Link: RouteLink };
});
vi.mock('@/lib/weldbooks/use-weldbooks-format', () => ({
  useWeldbooksFormat: () => ({
    formatDate: (value: string) => `on ${value.slice(0, 10)}`,
    formatDateTime: (value: string) => `at ${value}`,
  }),
}));
vi.mock('@/lib/api/domains/weldbooks-peppol', () => ({ peppolApi: env.api }));

import { renderWithProviders } from '../../invoices/components/test-utils';
import { PeppolCard } from './peppol-card';

const RUST = { backend: 'rust', modules: ['core', 'books'], unavailableFeatures: [] as string[] };

function state(overrides: Partial<PeppolState> = {}): PeppolState {
  return {
    entityId: 'ent_1',
    configured: true,
    sandbox: false,
    available: true,
    companyName: 'Acme BV',
    participantId: '0106:12345678',
    missing: [],
    registration: null,
    settings: { attachPdf: true, draftBills: true },
    ...overrides,
  };
}

const active = state({
  registration: {
    participantId: '0106:12345678',
    status: 'active',
    error: null,
    registeredAt: '2026-12-01T09:00:00Z',
    receivedCheckedAt: '2026-12-30T09:00:00Z',
  },
});

beforeEach(() => {
  setRuntimeConfig(RUST);
  env.canEdit = true;
  env.api.get.mockResolvedValue({ data: state() });
});

afterEach(() => {
  setRuntimeConfig(null);
  vi.clearAllMocks();
});

describe('PeppolCard', () => {
  it('is not there without an access point', async () => {
    setRuntimeConfig({ ...RUST, unavailableFeatures: ['books-peppol'] });
    renderWithProviders(<PeppolCard />);
    expect(screen.queryByTestId('peppol-card')).toBeNull();
    expect(env.api.get).not.toHaveBeenCalled();
  });

  it('hides for a company of a country that cannot join yet', async () => {
    env.api.get.mockResolvedValue({ data: state({ available: false }) });
    renderWithProviders(<PeppolCard />);
    await waitFor(() => expect(env.api.get).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByTestId('peppol-card')).toBeNull());
  });

  it('registers only after the person says they may', async () => {
    env.api.register.mockResolvedValue({ data: active });
    renderWithProviders(<PeppolCard />);
    const register = await screen.findByRole('button', { name: 'Register on Peppol' });
    expect(screen.getByText(/Acme BV will be registered as 0106:12345678/)).toBeInTheDocument();
    expect(register).toBeDisabled();
    await userEvent.click(screen.getByRole('checkbox'));
    await userEvent.click(register);
    expect(await screen.findByTestId('peppol-registered')).toHaveTextContent('0106:12345678');
    expect(env.toast.success).toHaveBeenCalled();
  });

  it('says what is missing and why a try failed', async () => {
    env.api.get.mockResolvedValue({
      data: state({
        missing: ['email', 'address'],
        registration: {
          participantId: '0106:12345678',
          status: 'failed',
          error: 'registered_elsewhere',
          registeredAt: null,
          receivedCheckedAt: null,
        },
      }),
    });
    renderWithProviders(<PeppolCard />);
    expect(within(await screen.findByTestId('peppol-missing')).getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByTestId('peppol-register-failed')).toHaveTextContent('another provider');
    expect(screen.queryByRole('button', { name: 'Register on Peppol' })).toBeNull();
  });

  it('saves a choice, checks for new e-invoices and asks before leaving', async () => {
    env.api.get.mockResolvedValue({ data: active });
    env.api.updateSettings.mockResolvedValue({ data: { ...active, settings: { attachPdf: true, draftBills: false } } });
    env.api.checkInbox.mockResolvedValue({ data: { received: 2 } });
    env.api.leave.mockResolvedValue({ data: state() });
    renderWithProviders(<PeppolCard />);
    const draftBills = await screen.findByRole('checkbox', { name: /Make a draft bill/ });
    await userEvent.click(draftBills);
    expect(env.api.updateSettings).toHaveBeenCalledWith({ draftBills: false });
    await waitFor(() => expect(draftBills).not.toBeChecked());
    await userEvent.click(screen.getByRole('button', { name: 'Check for new e-invoices' }));
    await waitFor(() => expect(env.toast.success).toHaveBeenCalledWith('New e-invoices: 2'));
    await userEvent.click(screen.getByRole('button', { name: 'End the registration' }));
    expect(env.api.leave).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'End the registration' }));
    expect(await screen.findByRole('button', { name: 'Register on Peppol' })).toBeInTheDocument();
  });

  it('only shows it to someone who may not change it', async () => {
    env.canEdit = false;
    env.api.get.mockResolvedValue({ data: active });
    renderWithProviders(<PeppolCard />);
    await screen.findByTestId('peppol-registered');
    expect(screen.queryByRole('button')).toBeNull();
    for (const choice of screen.getAllByRole('checkbox')) expect(choice).toBeDisabled();
  });
});
