import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import { DrivePublicLinkError } from '@weldsuite/core-api-client/domains/drive-public-links';
import type { DrivePublicLinkView } from '@weldsuite/core-api-client/schemas/drive-links';
import DriveSharePage, { previewKind } from './page';

const state = vi.hoisted(() => ({
  view: undefined as unknown,
  /** What the link opens once an access token is sent. */
  unlockedView: undefined as unknown,
  error: null as unknown,
  isLoading: false,
  framed: false,
  viewCalls: [] as { token: string; access: string | null }[],
  unlock: vi.fn(),
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: english, language: 'en', format: interpolate }) };
});
vi.mock('@/lib/i18n/date-locale', () => ({
  useDateLocale: () => ({ formatMedium: () => 'Jan 15, 2027' }),
}));
vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({ token: 'dlk_1.mac' }),
}));
vi.mock('../panel/framing', () => ({ isFramed: () => state.framed }));
vi.mock('@/hooks/queries/use-drive-queries', () => ({
  useDrivePublicLinkView: (token: string, access: string | null) => {
    state.viewCalls.push({ token, access });
    return { data: access && state.unlockedView ? state.unlockedView : state.view, error: state.error, isLoading: state.isLoading };
  },
  useUnlockDrivePublicLink: () => ({ mutate: state.unlock, isPending: false }),
  useDrivePublicLinkApi: () => ({
    contentUrl: (token: string, access?: string | null, download = false) =>
      `https://api.test/public/drive/links/${token}/content?${new URLSearchParams({
        ...(download ? { download: '1' } : {}),
        ...(access ? { access } : {}),
      }).toString()}`,
  }),
}));

const tp = en.welddrive.publicPage;

function view(overrides: Partial<DrivePublicLinkView> = {}): DrivePublicLinkView {
  return {
    needsPassword: false,
    allowDownload: true,
    expiresAt: null,
    file: { name: 'Plan.png', mimeType: 'image/png', fileType: 'image', size: 2048, updatedAt: null },
    ...overrides,
  };
}

describe('previewKind', () => {
  it('shows images, PDFs, video and audio, and nothing else', () => {
    expect(previewKind({ mimeType: 'image/jpeg', fileType: null })).toBe('image');
    expect(previewKind({ mimeType: 'application/pdf', fileType: 'pdf' })).toBe('pdf');
    expect(previewKind({ mimeType: 'video/mp4', fileType: null })).toBe('video');
    expect(previewKind({ mimeType: 'Audio/MPEG; codecs=mp3', fileType: null })).toBe('audio');
    expect(previewKind({ mimeType: 'application/zip', fileType: 'archive' })).toBeNull();
    expect(previewKind({ mimeType: null, fileType: 'image' })).toBeNull();
  });
});

describe('Public WeldDrive file page', () => {
  beforeEach(() => {
    state.view = view();
    state.unlockedView = undefined;
    state.error = null;
    state.isLoading = false;
    state.framed = false;
    state.viewCalls = [];
    state.unlock.mockReset();
    sessionStorage.clear();
  });
  afterEach(() => {
    document.head.querySelectorAll('meta[name="robots"], meta[name="referrer"]').forEach((el) => el.remove());
  });

  it('shows an image with its download, out of search engines and referrers', () => {
    render(<DriveSharePage />);
    expect(screen.getByRole('heading', { name: 'Plan.png' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Plan.png' }).getAttribute('src')).toBe(
      'https://api.test/public/drive/links/dlk_1.mac/content?',
    );
    expect(screen.getByRole('link', { name: tp.download }).getAttribute('href')).toBe(
      'https://api.test/public/drive/links/dlk_1.mac/content?download=1',
    );
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('noindex, nofollow');
    expect(document.head.querySelector('meta[name="referrer"]')?.getAttribute('content')).toBe('no-referrer');
    expect(document.title).toBe('Plan.png');
  });

  it('offers no download when the link allows none, and says so for a file it cannot show', () => {
    state.view = view({
      allowDownload: false,
      file: { name: 'Archive.zip', mimeType: 'application/zip', fileType: 'archive', size: 10, updatedAt: null },
    });
    render(<DriveSharePage />);
    expect(screen.queryByRole('link', { name: tp.download })).toBeNull();
    expect(screen.getByText(tp.noPreviewTitle)).toBeTruthy();
    expect(screen.getByText(tp.noPreviewNoDownload)).toBeTruthy();
  });

  it.each([
    ['image/heic', 'image', 'img'],
    ['video/quicktime', 'video', 'video'],
    ['audio/ogg', 'audio', 'audio'],
  ])('offers the download when this browser cannot show a file of type %s', (mimeType, fileType, element) => {
    state.view = view({ file: { name: 'Holiday', mimeType, fileType, size: 10, updatedAt: null } });
    const { container } = render(<DriveSharePage />);
    fireEvent.error(container.querySelector(element)!);
    expect(container.querySelector(element)).toBeNull();
    expect(screen.getByText(tp.noPreviewTitle)).toBeTruthy();
    expect(screen.getByText(tp.noPreviewDownload)).toBeTruthy();
  });

  it('asks for the password, says when it is wrong, and opens the file with the access it gives', async () => {
    state.view = view({ needsPassword: true, file: null });
    state.unlockedView = view({ needsPassword: true });
    state.unlock.mockImplementationOnce((_password: string, options: { onError: (error: unknown) => void }) =>
      options.onError(new DrivePublicLinkError('Wrong password', 401, 'WRONG_PASSWORD')),
    );
    render(<DriveSharePage />);
    const field = screen.getByLabelText(tp.passwordLabel);
    expect(field.getAttribute('autocomplete')).toBe('current-password');

    await userEvent.type(field, 'nope');
    await userEvent.click(screen.getByRole('button', { name: tp.open }));
    expect(state.unlock).toHaveBeenCalledWith('nope', expect.anything());
    expect(screen.getByRole('alert').textContent).toBe(tp.wrongPassword);
    expect(document.activeElement).toBe(screen.getByLabelText(tp.passwordLabel));

    state.unlock.mockImplementationOnce((_password: string, options: { onSuccess: (result: { access: string }) => void }) =>
      options.onSuccess({ access: '123.abc' }),
    );
    await userEvent.type(screen.getByLabelText(tp.passwordLabel), 'secret1');
    await userEvent.click(screen.getByRole('button', { name: tp.open }));
    expect(sessionStorage.getItem('welddrive-link-access:dlk_1.mac')).toBe('123.abc');
    expect(state.viewCalls[state.viewCalls.length - 1]).toEqual({ token: 'dlk_1.mac', access: '123.abc' });
    expect(screen.getByRole('img', { name: 'Plan.png' }).getAttribute('src')).toBe(
      'https://api.test/public/drive/links/dlk_1.mac/content?access=123.abc',
    );
  });

  it('asks again when the access token no longer opens the file', () => {
    sessionStorage.setItem('welddrive-link-access:dlk_1.mac', 'old.token');
    state.view = view({ needsPassword: true, file: null });
    render(<DriveSharePage />);
    expect(screen.getByLabelText(tp.passwordLabel)).toBeTruthy();
    expect(sessionStorage.getItem('welddrive-link-access:dlk_1.mac')).toBeNull();
  });

  it('says when there were too many tries', async () => {
    state.view = view({ needsPassword: true, file: null });
    state.unlock.mockImplementationOnce((_password: string, options: { onError: (error: unknown) => void }) =>
      options.onError(new DrivePublicLinkError('Too many requests', 429, 'RATE_LIMITED')),
    );
    render(<DriveSharePage />);
    await userEvent.type(screen.getByLabelText(tp.passwordLabel), 'secret1');
    await userEvent.click(screen.getByRole('button', { name: tp.open }));
    expect(screen.getByRole('alert').textContent).toBe(tp.tooManyTries);
  });

  it('shows nothing of the file inside another site', () => {
    state.framed = true;
    render(<DriveSharePage />);
    expect(screen.getByText(tp.framedTitle)).toBeTruthy();
    expect(screen.queryByRole('img', { name: 'Plan.png' })).toBeNull();
  });

  it.each([
    [new DrivePublicLinkError('Not found', 404, 'NOT_FOUND'), tp.notFoundTitle],
    [new DrivePublicLinkError('Expired', 410, 'LINK_EXPIRED'), tp.expiredTitle],
    [new DrivePublicLinkError('Slow down', 429, 'RATE_LIMITED'), tp.rateLimitedTitle],
    [new Error('offline'), tp.failedTitle],
  ])('explains a failure (%s)', (error, title) => {
    state.view = undefined;
    state.error = error;
    render(<DriveSharePage />);
    expect(screen.getByText(title)).toBeTruthy();
  });
});
