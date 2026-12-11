import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import type { DrivePublicLink, DrivePublicLinkState } from '@weldsuite/core-api-client/schemas/drive-links';
import { endOfDay, PublicLinkSection, publicLinkUrl } from './public-link-section';

const state = vi.hoisted(() => ({
  link: undefined as unknown,
  isLoading: false,
  isError: false,
  save: vi.fn(),
  remove: vi.fn(),
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: english, language: 'en', format: interpolate }) };
});
vi.mock('@/lib/i18n/date-locale', () => ({
  useDateLocale: () => ({ formatMedium: () => 'Jan 15, 2027', dateFnsLocale: undefined }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/hooks/queries/use-drive-queries', () => ({
  useDrivePublicLink: () => ({ data: state.link, isLoading: state.isLoading, isError: state.isError }),
  useSaveDrivePublicLink: () => ({ mutate: state.save, isPending: false }),
  useDeleteDrivePublicLink: () => ({ mutate: state.remove, isPending: false }),
}));

const tl = en.welddrive.publicLink;

function link(overrides: Partial<DrivePublicLink> = {}): DrivePublicLink {
  return {
    id: 'dlk_1',
    fileId: 'file_1',
    token: 'dlk_1.mac',
    hasPassword: false,
    allowDownload: true,
    expiresAt: null,
    expired: false,
    viewCount: 12,
    downloadCount: 3,
    lastViewedAt: null,
    createdById: 'user_1',
    createdAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-01T10:00:00Z',
    ...overrides,
  };
}

function linkState(overrides: Partial<DrivePublicLinkState> = {}): DrivePublicLinkState {
  return { allowed: true, linkable: true, configured: true, link: null, ...overrides };
}

describe('publicLinkUrl and endOfDay', () => {
  it('builds the visitor page address and lets a picked day last until it ends', () => {
    expect(publicLinkUrl('dlk_1.mac', 'https://app.test')).toBe('https://app.test/s/drive/dlk_1.mac');
    const end = endOfDay(new Date(2027, 0, 15, 8, 30));
    expect([end.getFullYear(), end.getMonth(), end.getDate(), end.getHours(), end.getMinutes()]).toEqual([2027, 0, 15, 23, 59]);
  });
});

describe('PublicLinkSection', () => {
  beforeEach(() => {
    state.link = linkState();
    state.isLoading = false;
    state.isError = false;
    state.save.mockReset();
    state.remove.mockReset();
  });

  it('says nothing about a file that cannot get a link', () => {
    state.link = linkState({ linkable: false });
    const { container } = render(<PublicLinkSection fileId="file_1" />);
    expect(container.textContent).toBe('');
  });

  it('turns a link on', async () => {
    render(<PublicLinkSection fileId="file_1" />);
    await userEvent.click(screen.getByRole('switch', { name: tl.title }));
    expect(state.save).toHaveBeenCalledWith({ fileId: 'file_1', input: {} }, expect.anything());
  });

  it('cannot turn one on while the workspace allows none', () => {
    state.link = linkState({ allowed: false });
    render(<PublicLinkSection fileId="file_1" />);
    expect((screen.getByRole('switch', { name: tl.title }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(tl.notAllowed)).toBeTruthy();
  });

  it('shows the link, its counts, and turns it off', async () => {
    state.link = linkState({ link: link() });
    render(<PublicLinkSection fileId="file_1" />);
    expect((screen.getByLabelText(tl.linkLabel) as HTMLInputElement).value).toBe(`${window.location.origin}/s/drive/dlk_1.mac`);
    expect(screen.getByText('12')).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy();
    await userEvent.click(screen.getByRole('switch', { name: tl.title }));
    expect(state.remove).toHaveBeenCalledWith('file_1', expect.anything());
  });

  it('asks for a long enough password only once a save was tried', async () => {
    state.link = linkState({ link: link() });
    render(<PublicLinkSection fileId="file_1" />);
    await userEvent.click(screen.getByRole('button', { name: tl.addPassword }));
    const field = screen.getByLabelText(tl.password);
    expect(field.getAttribute('autocomplete')).toBe('new-password');

    await userEvent.type(field, 'abc');
    expect(screen.queryByText(tl.passwordTooShort.replace('{min}', '6'))).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: tl.savePassword }));
    expect(screen.getByText(tl.passwordTooShort.replace('{min}', '6'))).toBeTruthy();
    expect(state.save).not.toHaveBeenCalled();

    await userEvent.type(field, 'def');
    await userEvent.click(screen.getByRole('button', { name: tl.savePassword }));
    expect(state.save).toHaveBeenCalledWith({ fileId: 'file_1', input: { password: 'abcdef' } }, expect.anything());
  });

  it('removes a password and turns downloads off', async () => {
    state.link = linkState({ link: link({ hasPassword: true }) });
    render(<PublicLinkSection fileId="file_1" />);
    await userEvent.click(screen.getByRole('button', { name: tl.removePassword }));
    expect(state.save).toHaveBeenLastCalledWith({ fileId: 'file_1', input: { password: null } }, expect.anything());
    await userEvent.click(screen.getByRole('switch', { name: tl.allowDownload }));
    expect(state.save).toHaveBeenLastCalledWith({ fileId: 'file_1', input: { allowDownload: false } }, expect.anything());
  });

  it('says when the link has expired', () => {
    state.link = linkState({ link: link({ expiresAt: '2026-12-01T22:59:59Z', expired: true }) });
    render(<PublicLinkSection fileId="file_1" />);
    expect(screen.getByText(tl.expiredNote.replace('{date}', 'Jan 15, 2027'))).toBeTruthy();
    expect(screen.getByRole('button', { name: tl.removeExpiry })).toBeTruthy();
  });
});
