import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';

const m = vi.hoisted(() => ({
  canManage: true,
  settings: {
    isLoading: false,
    error: null as Error | null,
    data: { allowPublicLinks: true } as { allowPublicLinks: boolean } | undefined,
    refetch: vi.fn(),
  },
  update: { mutateAsync: vi.fn(), isPending: false },
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('@/hooks/queries/use-drive-queries', () => ({
  useDriveSettings: () => m.settings,
  useUpdateDriveSettings: () => m.update,
}));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => m.canManage }));
vi.mock('sonner', () => ({ toast: m.toast }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: locale } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: locale }) };
});

import WeldDriveSettingsPage from './page';

const ts = en.welddrive.settings;

describe('WeldDrive settings page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.canManage = true;
    m.settings.isLoading = false;
    m.settings.error = null;
    m.settings.data = { allowPublicLinks: true };
    m.update.isPending = false;
    m.update.mutateAsync.mockResolvedValue({ allowPublicLinks: false });
  });

  it('shows the switch as stored', () => {
    render(<WeldDriveSettingsPage />);
    expect(screen.getByRole('heading', { name: ts.title })).toBeInTheDocument();
    expect(screen.getByText(ts.allowPublicLinks)).toBeInTheDocument();
    expect(screen.getByRole('switch')).toBeChecked();
    expect(screen.queryByText(ts.readOnly)).not.toBeInTheDocument();
  });

  it('asks before turning links off, then saves', async () => {
    render(<WeldDriveSettingsPage />);

    await userEvent.click(screen.getByRole('switch'));
    expect(m.update.mutateAsync).not.toHaveBeenCalled();
    expect(screen.getByText(ts.turnOffTitle)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: ts.turnOffConfirm }));

    expect(m.update.mutateAsync).toHaveBeenCalledWith({ allowPublicLinks: false });
    await waitFor(() => expect(m.toast.success).toHaveBeenCalledWith(ts.saved));
    await waitFor(() => expect(screen.queryByText(ts.turnOffTitle)).not.toBeInTheDocument());
  });

  it('keeps links on when the question is cancelled', async () => {
    render(<WeldDriveSettingsPage />);

    await userEvent.click(screen.getByRole('switch'));
    await userEvent.click(screen.getByRole('button', { name: ts.cancel }));

    expect(m.update.mutateAsync).not.toHaveBeenCalled();
  });

  it('turns links on without asking', async () => {
    m.settings.data = { allowPublicLinks: false };
    render(<WeldDriveSettingsPage />);

    await userEvent.click(screen.getByRole('switch'));

    expect(screen.queryByText(ts.turnOffTitle)).not.toBeInTheDocument();
    expect(m.update.mutateAsync).toHaveBeenCalledWith({ allowPublicLinks: true });
    await waitFor(() => expect(m.toast.success).toHaveBeenCalledWith(ts.saved));
  });

  it('says so when saving fails', async () => {
    m.settings.data = { allowPublicLinks: false };
    m.update.mutateAsync.mockRejectedValue(new Error('down'));
    render(<WeldDriveSettingsPage />);

    await userEvent.click(screen.getByRole('switch'));

    await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith(ts.saveFailed));
    expect(m.toast.success).not.toHaveBeenCalled();
  });

  it('is read-only without settings:manage', () => {
    m.canManage = false;
    render(<WeldDriveSettingsPage />);
    expect(screen.getByText(ts.readOnly)).toBeInTheDocument();
    expect(screen.getByRole('switch')).toBeDisabled();
  });

  it('offers a retry when the settings cannot be read', async () => {
    m.settings.error = new Error('down');
    m.settings.data = undefined;
    render(<WeldDriveSettingsPage />);

    expect(screen.getByText(ts.loadFailed)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: ts.retry }));
    expect(m.settings.refetch).toHaveBeenCalled();
  });

  it('shows a loader while reading', () => {
    m.settings.isLoading = true;
    render(<WeldDriveSettingsPage />);
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });
});
