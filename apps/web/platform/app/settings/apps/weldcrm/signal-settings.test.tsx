import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';

const m = vi.hoisted(() => ({
  settings: { data: undefined as unknown, isLoading: false, isError: false, refetch: vi.fn() },
  mutate: vi.fn(),
  canManage: true,
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: locale } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: locale }) };
});
vi.mock('@weldsuite/permissions/react', () => ({
  usePermissions: () => ({ can: (key: string) => key === 'settings:manage' && m.canManage }),
}));
vi.mock('@/hooks/queries/use-crm-settings-queries', () => ({
  useCrmSettings: () => m.settings,
  useUpdateCrmSettings: () => ({ mutate: m.mutate, isPending: false }),
}));

import { SignalSettings } from './signal-settings';

const copy = en.crmInbox;
const kinds = { invoice_overdue: true, sign_stalled: true, reply_interested: true, support_unhappy: true, support_late: false, usage_up: true, usage_down: true };

describe('SignalSettings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.canManage = true;
    m.settings = { data: { signals: { kinds, usagePeople: false } }, isLoading: false, isError: false, refetch: vi.fn() };
  });

  it('shows each kind with its state and saves only the one switched', async () => {
    render(<SignalSettings />);
    expect(screen.getAllByRole('switch')).toHaveLength(8);
    expect(screen.getByRole('switch', { name: copy.kinds.support_late })).not.toBeChecked();
    const invoices = screen.getByRole('switch', { name: copy.kinds.invoice_overdue });
    expect(invoices).toBeChecked();
    expect(invoices).toHaveAccessibleDescription(copy.settings.kinds.invoice_overdue);
    await userEvent.click(invoices);
    expect(m.mutate).toHaveBeenCalledWith({ signals: { kinds: { invoice_overdue: false } } }, expect.anything());
  });

  it('watches people only when switched on, and only with more usage on', async () => {
    const { rerender } = render(<SignalSettings />);
    const people = () => screen.getByRole('switch', { name: copy.settings.usagePeople });
    expect(people()).not.toBeChecked();
    expect(people()).toHaveAccessibleDescription(copy.settings.usagePeopleHint);
    await userEvent.click(people());
    expect(m.mutate).toHaveBeenCalledWith({ signals: { usagePeople: true } }, expect.anything());
    m.settings = { ...m.settings, data: { signals: { kinds: { ...kinds, usage_up: false }, usagePeople: true } } };
    rerender(<SignalSettings />);
    expect(people()).toBeDisabled();
    expect(people()).not.toBeChecked();
  });

  it('is read-only without settings:manage', () => {
    m.canManage = false;
    render(<SignalSettings />);
    for (const kind of screen.getAllByRole('switch')) expect(kind).toBeDisabled();
  });

  it('offers a retry when the settings cannot be loaded', () => {
    m.settings = { ...m.settings, data: undefined, isError: true };
    render(<SignalSettings />);
    expect(screen.getByText(copy.settings.loadFailed)).toBeInTheDocument();
  });
});
