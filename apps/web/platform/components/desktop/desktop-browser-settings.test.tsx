import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';

const clearData = vi.fn(async () => true);
const update = vi.fn();
let settings: Record<string, unknown> = {};

const desktop = { getAppInfo: async () => ({ appUrl: 'https://app.test', version: '0.7.0' }), browser: { clearData } };
vi.mock('@/lib/desktop', () => ({ getDesktop: () => desktop, isDesktop: () => true }));
vi.mock('@/hooks/use-desktop-settings', () => ({
  useDesktopSettings: () => ({ settings, loading: false, restartRequired: [], update, relaunch: vi.fn() }),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

import { DesktopSettingsPanel } from './desktop-settings';

const base = { autoLaunch: false, startMinimized: false, closeToTray: true, notificationsEnabled: true, hardwareAcceleration: true };

const mount = () =>
  render(
    <I18nProvider initialLanguage="en">
      <DesktopSettingsPanel />
    </I18nProvider>,
  );

describe('the desktop app settings for websites', () => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.scrollIntoView ??= () => undefined;
  beforeEach(() => {
    vi.clearAllMocks();
    settings = { ...base, linksOpen: 'tab' };
  });

  it('lets someone always use their own browser', async () => {
    mount();
    await userEvent.click(screen.getByRole('combobox', { name: 'Links to websites' }));
    await userEvent.click(await screen.findByRole('option', { name: 'In your own browser' }));
    expect(update).toHaveBeenCalledWith({ linksOpen: 'browser' });
  });

  it('clears what websites left', async () => {
    mount();
    await userEvent.click(screen.getByRole('button', { name: 'Clear browsing data' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Browsing data cleared'));
    clearData.mockRejectedValueOnce(new Error('gone'));
    await userEvent.click(screen.getByRole('button', { name: 'Clear browsing data' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
  });

  it('shows neither in a shell without websites in tabs', () => {
    settings = base;
    mount();
    expect(screen.queryByText('Links to websites')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear browsing data' })).toBeNull();
  });
});
