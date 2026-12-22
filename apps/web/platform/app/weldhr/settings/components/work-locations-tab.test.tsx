import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';
import type { HrWorkLocation } from '@weldsuite/app-api-client/domains/weldhr';
import { WorkLocationsTab } from './work-locations-tab';

const t = en.weldhr.settings.workLocations;
const common = en.weldhr.common;
const ROW_MENU = 'Open row actions';

const state = vi.hoisted(() => ({
  canManage: true,
  locations: undefined as unknown,
  settings: undefined as unknown,
  isLoading: false,
  error: null as Error | null,
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  updateSettings: vi.fn(),
  position: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('sonner', () => ({ toast: state.toast }));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: () => state.canManage }) }));
vi.mock('../../lib/geolocation', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../lib/geolocation')>();
  return { ...original, getDevicePosition: () => state.position() };
});
vi.mock('@/hooks/queries/use-weldhr-queries', () => ({
  useHrWorkLocations: () => ({ data: state.locations, isLoading: state.isLoading, error: state.error }),
  useHrSettings: () => ({ data: state.settings }),
  useUpdateHrSettings: () => ({ mutateAsync: state.updateSettings, isPending: false }),
  useCreateHrWorkLocation: () => ({ mutateAsync: state.create, isPending: false }),
  useUpdateHrWorkLocation: () => ({ mutateAsync: state.update, isPending: false }),
  useDeleteHrWorkLocation: () => ({ mutateAsync: state.remove, isPending: false }),
}));

import { GeolocationError } from '../../lib/geolocation';

function location(over: Partial<HrWorkLocation> & { id: string }): HrWorkLocation {
  return {
    name: `Place ${over.id}`,
    address: null,
    latitude: 52.37,
    longitude: 4.89,
    radiusMeters: 100,
    isActive: true,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...over,
  };
}

function rowOf(name: string): HTMLElement {
  const row = screen.getByRole('button', { name }).closest<HTMLElement>('div.group');
  if (!row) throw new Error(`No list row for ${name}`);
  return row;
}

function renderTab() {
  return render(
    <I18nProvider initialLanguage="en">
      <WorkLocationsTab />
    </I18nProvider>,
  );
}

beforeEach(() => {
  state.canManage = true;
  state.isLoading = false;
  state.error = null;
  state.create = vi.fn().mockResolvedValue({});
  state.update = vi.fn().mockResolvedValue({});
  state.remove = vi.fn().mockResolvedValue(undefined);
  state.updateSettings = vi.fn().mockResolvedValue({});
  state.position = vi.fn().mockResolvedValue({ latitude: 51.1234567, longitude: 5.7654321 });
  state.toast.success.mockReset();
  state.toast.error.mockReset();
  state.settings = { clockInRequiresLocation: false };
  state.locations = [
    location({ id: 'wl_hq', name: 'Head office', address: 'Main street 1', radiusMeters: 150 }),
    location({ id: 'wl_old', name: 'Old depot', isActive: false }),
  ];
});

describe('WorkLocationsTab', () => {
  it('shows name, address, coordinates and radius', () => {
    renderTab();
    const row = within(rowOf('Head office'));
    expect(row.getByText('Main street 1')).toBeInTheDocument();
    expect(row.getByText('52.37000, 4.89000')).toBeInTheDocument();
    expect(row.getByText('150 m')).toBeInTheDocument();
    expect(screen.getByText(t.active)).toBeInTheDocument();
    expect(screen.getByText(t.inactive)).toBeInTheDocument();
  });

  it('searches by name and address', async () => {
    const user = userEvent.setup();
    renderTab();
    await user.type(screen.getByPlaceholderText(t.name), 'main street');
    expect(screen.getByRole('button', { name: 'Head office' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Old depot' })).not.toBeInTheDocument();
  });

  it('shows loading, an error, and the empty table with one line', () => {
    state.isLoading = true;
    const first = renderTab();
    expect(screen.queryByText(t.emptyTitle)).not.toBeInTheDocument();
    first.unmount();

    state.isLoading = false;
    state.error = new Error('Server down');
    const second = renderTab();
    expect(screen.getByRole('alert')).toHaveTextContent('Server down');
    second.unmount();

    state.error = null;
    state.locations = [];
    renderTab();
    expect(screen.getByText(t.emptyTitle)).toBeInTheDocument();
    expect(screen.getByText(t.radius)).toBeInTheDocument();
  });

  it('saves the clock-in switch, and toasts a failure', async () => {
    const user = userEvent.setup();
    state.updateSettings = vi.fn().mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('No way'));
    renderTab();
    await user.click(screen.getByRole('switch', { name: t.requireTitle }));
    await waitFor(() => expect(state.updateSettings).toHaveBeenCalledWith({ clockInRequiresLocation: true }));
    await waitFor(() => expect(state.toast.success).toHaveBeenCalledWith(t.requireSaved));
    await user.click(screen.getByRole('switch', { name: t.requireTitle }));
    await waitFor(() => expect(state.toast.error).toHaveBeenCalledWith('No way'));
  });

  it('warns when the clock-in rule is on and no location is active', () => {
    state.settings = { clockInRequiresLocation: true };
    state.locations = [location({ id: 'wl_old', name: 'Old depot', isActive: false })];
    renderTab();
    expect(screen.getByText(t.noActiveWarning)).toBeInTheDocument();
  });

  it('has no add, edit, menu or switch without permission', () => {
    state.canManage = false;
    renderTab();
    expect(screen.queryByRole('button', { name: t.add })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Head office' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: ROW_MENU })).not.toBeInTheDocument();
    expect(screen.getByRole('switch', { name: t.requireTitle })).toBeDisabled();
  });

  it('creates a location from typed coordinates', async () => {
    const user = userEvent.setup();
    renderTab();
    await user.click(screen.getByRole('button', { name: t.add }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: common.save })).toBeDisabled();
    await user.type(within(dialog).getByLabelText(t.name), '  Warehouse ');
    await user.type(within(dialog).getByLabelText(t.latitude), '95');
    await user.type(within(dialog).getByLabelText(t.longitude), '4.5');
    expect(await within(dialog).findByText(t.coordinatesInvalid)).toBeInTheDocument();
    await user.clear(within(dialog).getByLabelText(t.latitude));
    await user.type(within(dialog).getByLabelText(t.latitude), '52.5');
    await user.click(within(dialog).getByRole('switch'));
    await waitFor(() => expect(within(dialog).getByRole('button', { name: common.save })).toBeEnabled());
    await user.click(within(dialog).getByRole('button', { name: common.save }));
    await waitFor(() =>
      expect(state.create).toHaveBeenCalledWith({
        name: 'Warehouse',
        address: null,
        latitude: 52.5,
        longitude: 4.5,
        radiusMeters: 100,
        isActive: false,
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('fills the coordinates from the device', async () => {
    const user = userEvent.setup();
    renderTab();
    await user.click(screen.getByRole('button', { name: t.add }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: t.useMyLocation }));
    await waitFor(() => expect(within(dialog).getByLabelText(t.latitude)).toHaveValue(51.123457));
    expect(within(dialog).getByLabelText(t.longitude)).toHaveValue(5.765432);
  });

  it('explains why the device position failed', async () => {
    const user = userEvent.setup();
    state.position = vi
      .fn()
      .mockRejectedValueOnce(new GeolocationError('denied'))
      .mockRejectedValueOnce(new Error('weird'));
    renderTab();
    await user.click(screen.getByRole('button', { name: t.add }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: t.useMyLocation }));
    expect(await within(dialog).findByText(t.locationDenied)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: t.useMyLocation }));
    expect(await within(dialog).findByText(t.locationUnavailable)).toBeInTheDocument();
  });

  it('shows the error when saving fails, and cancels', async () => {
    const user = userEvent.setup();
    state.create = vi.fn().mockRejectedValue(new Error('Name taken'));
    renderTab();
    await user.click(screen.getByRole('button', { name: t.add }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(t.name), 'Warehouse');
    await user.type(within(dialog).getByLabelText(t.latitude), '52');
    await user.type(within(dialog).getByLabelText(t.longitude), '4');
    await waitFor(() => expect(within(dialog).getByRole('button', { name: common.save })).toBeEnabled());
    await user.click(within(dialog).getByRole('button', { name: common.save }));
    expect(await within(dialog).findByText('Name taken')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: common.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('updates a location from the row click and opens it from the menu', async () => {
    const user = userEvent.setup();
    renderTab();
    await user.click(screen.getByRole('button', { name: 'Head office' }));
    let dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(t.editTitle)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: common.save }));
    await waitFor(() =>
      expect(state.update).toHaveBeenCalledWith({
        id: 'wl_hq',
        name: 'Head office',
        address: 'Main street 1',
        latitude: 52.37,
        longitude: 4.89,
        radiusMeters: 150,
        isActive: true,
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await user.click(within(rowOf('Old depot')).getByRole('button', { name: ROW_MENU }));
    await user.click(await screen.findByRole('menuitem', { name: common.edit }));
    dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByDisplayValue('Old depot')).toBeInTheDocument();
  });

  it('deletes after confirming, and toasts a failure', async () => {
    const user = userEvent.setup();
    state.remove = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('In use'));
    renderTab();
    await user.click(within(rowOf('Head office')).getByRole('button', { name: ROW_MENU }));
    await user.click(await screen.findByRole('menuitem', { name: common.delete }));
    let dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(t.deleteTitle);
    fireEvent.click(within(dialog).getByRole('button', { name: common.delete }));
    await waitFor(() => expect(state.remove).toHaveBeenCalledWith('wl_hq'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await user.click(within(rowOf('Old depot')).getByRole('button', { name: ROW_MENU }));
    await user.click(await screen.findByRole('menuitem', { name: common.delete }));
    dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: common.delete }));
    await waitFor(() => expect(state.toast.error).toHaveBeenCalledWith('In use'));
  });
});
