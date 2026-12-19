import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '@weldsuite/api-client';
import { en } from '@weldsuite/i18n/locales/en';
import type { WorkspaceExport } from '@weldsuite/app-api-client/schemas/workspace-exports';

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const member = vi.hoisted(() => ({ role: 'OWNER' as string }));
vi.mock('@/hooks/use-current-member', () => ({
  useCurrentMember: () => ({
    data: { id: 'm1', userId: 'u1', role: member.role },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  }),
}));

const api = vi.hoisted(() => ({ workspaceExports: {} as Record<string, ReturnType<typeof vi.fn>> }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: () => Promise.resolve({}) }) }));
vi.mock('@weldsuite/app-api-client/domains/workspace-exports', () => ({
  createWorkspaceExportsApi: () => api.workspaceExports,
}));
vi.mock('@/lib/api/public-env', () => ({ getAppApiUrl: () => 'https://api.example.test' }));

import { installPointerPolyfills, renderWithProviders } from '@/app/weldbooks/banking/feeds/test-support';
import ExportSettingsPage from './page';
import { exportDownloadUrl, formatBytes } from './format';

const ts = en.settings.export;

function makeExport(overrides: Partial<WorkspaceExport> = {}): WorkspaceExport {
  return {
    id: 'wsexp_1',
    status: 'ready',
    requestedBy: 'user_1',
    requestedByName: 'Sam Owner',
    createdAt: '2026-12-01T10:00:00.000Z',
    startedAt: '2026-12-01T10:00:05.000Z',
    completedAt: '2026-12-01T10:20:00.000Z',
    expiresAt: '2026-12-08T10:20:00.000Z',
    tables: 120,
    rows: 5000,
    files: 40,
    bytes: 2_500_000_000,
    error: null,
    ...overrides,
  };
}

let items: WorkspaceExport[];

beforeAll(() => installPointerPolyfills());

beforeEach(() => {
  member.role = 'OWNER';
  items = [makeExport()];
  toast.success.mockClear();
  toast.error.mockClear();
  api.workspaceExports.list = vi.fn(async () => ({ data: items }));
  api.workspaceExports.create = vi.fn(async () => ({ data: makeExport({ id: 'wsexp_2', status: 'pending', bytes: null }) }));
  api.workspaceExports.download = vi.fn(async () => ({ data: { path: '/public/workspace-exports/abc', expiresAt: '2026-12-01T11:00:00.000Z' } }));
  api.workspaceExports.remove = vi.fn(async () => undefined);
});

describe('ExportSettingsPage', () => {
  it('shows an owner the explanation, the button and the list', async () => {
    renderWithProviders(<ExportSettingsPage />);

    expect(await screen.findByText('Sam Owner')).toBeTruthy();
    expect(screen.getByRole('heading', { name: ts.title })).toBeTruthy();
    expect(screen.getByText(ts.about.everyone)).toBeTruthy();
    expect(screen.getByText(ts.status.ready)).toBeTruthy();
    expect(screen.getByText('2.5 GB')).toBeTruthy();
    expect((screen.getByRole('button', { name: ts.start.button }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByRole('button', { name: ts.actions.download })).toBeTruthy();
    // The table sits in a named, focusable region, so it can be scrolled by keyboard.
    expect(screen.getByRole('region', { name: ts.list.tableLabel }).tabIndex).toBe(0);
  });

  it('tells a non-owner only the owner can export, without a button or a list request', () => {
    member.role = 'ADMIN';
    renderWithProviders(<ExportSettingsPage />);

    expect(screen.getByText(ts.ownerOnly)).toBeTruthy();
    expect(screen.getByText(ts.about.data)).toBeTruthy();
    expect(screen.queryByRole('button', { name: ts.start.button })).toBeNull();
    expect(api.workspaceExports.list).not.toHaveBeenCalled();
  });

  it('shows the empty state when there are no exports', async () => {
    items = [];
    renderWithProviders(<ExportSettingsPage />);

    expect(await screen.findByText(ts.list.emptyTitle)).toBeTruthy();
  });

  it('asks for confirmation, then starts an export', async () => {
    const user = userEvent.setup();
    renderWithProviders(<ExportSettingsPage />);

    await user.click(await screen.findByRole('button', { name: ts.start.button }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(ts.start.dialogEveryone)).toBeTruthy();
    expect(api.workspaceExports.create).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: ts.start.confirm }));

    await waitFor(() => expect(api.workspaceExports.create).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(ts.start.started));
  });

  it('says so when an export is already running', async () => {
    const user = userEvent.setup();
    api.workspaceExports.create = vi.fn(async () => {
      throw new ApiError('Conflict', 409, { error: { code: 'CONFLICT', message: 'Conflict' } });
    });
    renderWithProviders(<ExportSettingsPage />);

    await user.click(await screen.findByRole('button', { name: ts.start.button }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: ts.start.confirm }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(ts.start.alreadyRunning));
  });

  it('disables the button while an export is pending or running, offers no delete for it, and shows a failure', async () => {
    items = [
      makeExport({ id: 'wsexp_3', status: 'running', bytes: null, tables: null, rows: null, files: null, expiresAt: null }),
      makeExport({ id: 'wsexp_4', status: 'failed', error: 'Out of disk space', bytes: null, expiresAt: null }),
    ];
    renderWithProviders(<ExportSettingsPage />);

    expect(await screen.findByText(ts.failedHint)).toBeTruthy();
    expect((screen.getByRole('button', { name: ts.start.button }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: ts.actions.download })).toBeNull();
    // Only the failed export can be deleted; the running one has no delete button.
    expect(screen.getAllByRole('button', { name: ts.actions.delete })).toHaveLength(1);
  });

  it('deletes an export after confirming', async () => {
    const user = userEvent.setup();
    renderWithProviders(<ExportSettingsPage />);

    await user.click(await screen.findByRole('button', { name: ts.actions.delete }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: ts.delete.confirm }));

    await waitFor(() => expect(api.workspaceExports.remove).toHaveBeenCalledWith('wsexp_1'));
  });
});

describe('export helpers', () => {
  it('formats sizes in decimal units', () => {
    expect(formatBytes(0, 'en')).toBe('0 byte');
    expect(formatBytes(1_500, 'en')).toBe('1.5 kB');
    expect(formatBytes(2_500_000_000, 'en')).toBe('2.5 GB');
  });

  it('only follows server-relative download paths', () => {
    expect(exportDownloadUrl('/public/workspace-exports/abc', 'https://api.example.test')).toBe(
      'https://api.example.test/public/workspace-exports/abc',
    );
    expect(exportDownloadUrl('https://evil.test/x', 'https://api.example.test')).toBeNull();
    expect(exportDownloadUrl('//evil.test/x', 'https://api.example.test')).toBeNull();
  });
});
