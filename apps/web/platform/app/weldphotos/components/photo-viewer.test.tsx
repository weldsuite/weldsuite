import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Photo } from '@weldsuite/app-api-client/schemas/photos';
import { en } from '@weldsuite/i18n/locales/en';

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english, language: 'en', format: (text: string) => text, plural: () => '' }) };
});

import { PhotoGrid } from './photo-grid';
import { PhotoViewer } from './photo-viewer';

const photo = (id: string): Photo =>
  ({ id, name: `${id}.jpg`, kind: 'image', mimeType: 'image/jpeg', url: `https://files.example/${id}`, thumbnailUrl: null, width: 400, height: 300, takenAt: '2026-12-01T10:00:00Z', createdAt: '2026-12-01T10:00:00Z', isFavorite: true, durationMs: null }) as unknown as Photo;

afterEach(cleanup);

describe('the viewer after its photo left the list', () => {
  it('goes on from where the photo was', () => {
    const onShow = vi.fn();
    // b was between a and c, and is no longer a favourite.
    render(<PhotoViewer photo={photo('b')} photos={[photo('a'), photo('c')]} place={1} onShow={onShow} onClose={vi.fn()} onDownload={vi.fn()} actions={null} />);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'ArrowRight' });
    expect(onShow).toHaveBeenLastCalledWith('c');
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'ArrowLeft' });
    expect(onShow).toHaveBeenLastCalledWith('a');
  });
});

describe('loading more photos', () => {
  it('waits for the button after a failure', async () => {
    const onMore = vi.fn();
    const observe = vi.fn();
    vi.stubGlobal('IntersectionObserver', class { observe = observe; disconnect = vi.fn(); });
    render(<PhotoGrid photos={[photo('a')]} hasMore moreFailed onMore={onMore} />);
    expect(observe).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: en.common.actions.retry }));
    expect(onMore).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  });
});
