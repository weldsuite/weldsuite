import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import type { LegalEntityRegistration } from '@weldsuite/app-api-client/schemas/legal-entities';

const m = vi.hoisted(() => ({
  list: { data: undefined as unknown, isLoading: false, error: null as unknown, refetch: vi.fn() },
  remove: vi.fn(),
  save: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('sonner', () => ({ toast: m.toast }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: locale } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: locale }) };
});
vi.mock('@/hooks/queries/use-legal-entities-queries', () => ({
  useLegalEntityRegistrations: () => m.list,
  useDeleteRegistration: () => ({ mutateAsync: m.remove, isPending: false }),
  useSaveRegistration: () => ({ mutateAsync: m.save, isPending: false }),
}));
vi.mock('@/components/settings/country-select', () => ({
  CountrySelect: ({ value }: { value: string }) => <span data-testid="country">{value}</span>,
}));

import { RegistrationList, registrationNeedsRegion } from './registration-list';

const tr = en.settings.legalEntities.registrations;
const del = en.settings.legalEntities.detail.delete;
const ROW_MENU = 'Open row actions';

function registration(overrides: Partial<LegalEntityRegistration> = {}): LegalEntityRegistration {
  return {
    id: 'reg_1',
    entityId: 'ent_1',
    type: 'vat',
    number: 'NL123456789B01',
    country: 'NL',
    region: null,
    label: 'Main',
    validFrom: null,
    validTo: null,
    isPrimary: true,
    verifiedAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

function renderList(canEdit = true) {
  return render(<RegistrationList entityId="ent_1" jurisdictionCode="NL" canEdit={canEdit} />);
}

beforeEach(() => {
  m.list = { data: [], isLoading: false, error: null, refetch: vi.fn() };
  m.remove.mockReset();
  m.remove.mockResolvedValue(undefined);
  m.save.mockReset();
  m.save.mockResolvedValue(undefined);
  m.toast.success.mockReset();
});

describe('registrationNeedsRegion', () => {
  it('is true only for the US state types', () => {
    expect(registrationNeedsRegion('us_state_withholding')).toBe(true);
    expect(registrationNeedsRegion('us_state_unemployment')).toBe(true);
    expect(registrationNeedsRegion('vat')).toBe(false);
  });
});

describe('RegistrationList', () => {
  it('shows a loader while loading', () => {
    m.list = { ...m.list, data: undefined, isLoading: true };
    renderList();
    expect(screen.queryByText(tr.empty)).not.toBeInTheDocument();
  });

  it('offers a retry on error', () => {
    m.list = { ...m.list, data: undefined, error: new Error('x') };
    renderList();
    expect(screen.getByText(tr.loadFailed)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /retry|try again/i }));
    expect(m.list.refetch).toHaveBeenCalled();
  });

  it('keeps the headers and one line when empty, with the add button', async () => {
    renderList();
    expect(screen.getByText(tr.empty)).toBeInTheDocument();
    expect(screen.getByText(tr.number)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: tr.add }));
    expect(await screen.findByRole('heading', { name: tr.addTitle })).toBeInTheDocument();
  });

  it('has no add button or row menu for a read-only user', () => {
    m.list = { ...m.list, data: [registration()] };
    renderList(false);
    expect(screen.queryByRole('button', { name: tr.add })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: ROW_MENU })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.settings.legalEntities.registrations.types.vat })).not.toBeInTheDocument();
  });

  it('renders type, primary badge, number and the country summary', () => {
    m.list = {
      ...m.list,
      data: [registration(), registration({ id: 'reg_2', type: 'us_state_withholding', number: 'W1', isPrimary: false, country: 'US', region: 'CA', label: null })],
    };
    renderList();
    expect(screen.getByText(tr.types.vat)).toBeInTheDocument();
    expect(screen.getAllByText(tr.primaryBadge)).toHaveLength(1);
    expect(screen.getByText('NL123456789B01')).toBeInTheDocument();
    expect(screen.getByText('NL · Main')).toBeInTheDocument();
    expect(screen.getByText('US · CA')).toBeInTheDocument();
  });

  it('opens the edit dialog from a row click with the number filled in', async () => {
    m.list = { ...m.list, data: [registration()] };
    renderList();
    fireEvent.click(screen.getByRole('button', { name: tr.types.vat }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: tr.editTitle })).toBeInTheDocument();
    expect(within(dialog).getByDisplayValue('NL123456789B01')).toBeInTheDocument();
  });

  it('opens the edit dialog from the Edit menu item and saves an update', async () => {
    const user = userEvent.setup();
    m.list = { ...m.list, data: [registration()] };
    renderList();
    await user.click(screen.getByRole('button', { name: ROW_MENU }));
    await user.click(await screen.findByRole('menuitem', { name: tr.editTitle }));
    const dialog = await screen.findByRole('dialog');
    const number = within(dialog).getByDisplayValue('NL123456789B01');
    await user.clear(number);
    await user.type(number, 'nl 987654321 b01');
    await user.click(within(dialog).getByRole('button', { name: en.common.actions.save }));
    await waitFor(() =>
      expect(m.save).toHaveBeenCalledWith({
        id: 'reg_1',
        update: { number: 'NL987654321B01', country: 'NL', region: null, label: 'Main', isPrimary: true },
      }),
    );
    await waitFor(() => expect(m.toast.success).toHaveBeenCalledWith(tr.saved));
  });

  it('adds a registration with the entity country as default', async () => {
    const user = userEvent.setup();
    renderList();
    await user.click(screen.getByRole('button', { name: tr.add }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByTestId('country')).toHaveTextContent('NL');
    await user.type(within(dialog).getByLabelText(tr.number), 'NL123456789B01');
    await user.click(within(dialog).getByRole('button', { name: en.common.actions.save }));
    await waitFor(() =>
      expect(m.save).toHaveBeenCalledWith({
        create: { type: 'vat', number: 'NL123456789B01', country: 'NL', region: null, label: null, isPrimary: false },
      }),
    );
  });

  it('asks for a number and rejects an invalid one', async () => {
    const user = userEvent.setup();
    renderList();
    await user.click(screen.getByRole('button', { name: tr.add }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: en.common.actions.save }));
    expect(await within(dialog).findByText(tr.numberRequired)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(tr.number), 'abc');
    await user.click(within(dialog).getByRole('button', { name: en.common.actions.save }));
    expect(await within(dialog).findByText(tr.invalidNumber.vat)).toBeInTheDocument();
    expect(m.save).not.toHaveBeenCalled();
  });

  it('shows the error when saving fails, and closes on cancel', async () => {
    const user = userEvent.setup();
    m.save.mockRejectedValue(new Error('Server said no'));
    renderList();
    await user.click(screen.getByRole('button', { name: tr.add }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(tr.number), 'NL123456789B01');
    await user.click(within(dialog).getByRole('button', { name: en.common.actions.save }));
    expect(await within(dialog).findByText('Server said no')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: en.common.actions.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('falls back to the generic message for a non-Error rejection', async () => {
    const user = userEvent.setup();
    m.save.mockRejectedValue('nope');
    renderList();
    await user.click(screen.getByRole('button', { name: tr.add }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(tr.number), 'NL123456789B01');
    await user.click(within(dialog).getByRole('button', { name: en.common.actions.save }));
    expect(await within(dialog).findByText(tr.failed)).toBeInTheDocument();
  });

  it('shows the state picker and requires a state for US state registrations', async () => {
    const user = userEvent.setup();
    m.list = { ...m.list, data: [registration({ type: 'us_state_withholding', number: 'W123', country: 'US', region: null, label: null })] };
    renderList();
    await user.click(screen.getByRole('button', { name: ROW_MENU }));
    await user.click(await screen.findByRole('menuitem', { name: tr.editTitle }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByTestId('country')).not.toBeInTheDocument();
    expect(within(dialog).getAllByText(tr.regionPlaceholder).length).toBeGreaterThan(0);
    await user.click(within(dialog).getByRole('button', { name: en.common.actions.save }));
    expect((await within(dialog).findAllByText(tr.regionRequired)).length).toBeGreaterThan(0);
    expect(m.save).not.toHaveBeenCalled();
  });

  it('deletes once confirmed', async () => {
    const user = userEvent.setup();
    m.list = { ...m.list, data: [registration()] };
    renderList();
    await user.click(screen.getByRole('button', { name: ROW_MENU }));
    await user.click(await screen.findByRole('menuitem', { name: del }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: del }));
    await waitFor(() => expect(m.remove).toHaveBeenCalledWith('reg_1'));
    await waitFor(() => expect(m.toast.success).toHaveBeenCalledWith(tr.deleted));
  });

  it('shows the error in the dialog when the delete fails', async () => {
    const user = userEvent.setup();
    m.remove.mockRejectedValue(new Error('Boom'));
    m.list = { ...m.list, data: [registration()] };
    renderList();
    await user.click(screen.getByRole('button', { name: ROW_MENU }));
    await user.click(await screen.findByRole('menuitem', { name: del }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: del }));
    expect(await within(dialog).findByText('Boom')).toBeInTheDocument();
  });

  it('uses the generic message for a non-Error delete failure and closes on cancel', async () => {
    const user = userEvent.setup();
    m.remove.mockRejectedValue('nope');
    m.list = { ...m.list, data: [registration()] };
    renderList();
    await user.click(screen.getByRole('button', { name: ROW_MENU }));
    await user.click(await screen.findByRole('menuitem', { name: del }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: del }));
    expect(await within(dialog).findByText(tr.failed)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: en.common.actions.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});
