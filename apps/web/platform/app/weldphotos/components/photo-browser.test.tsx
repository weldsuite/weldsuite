import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Photo, PhotoAlbum } from '@weldsuite/app-api-client/schemas/photos';
import { en } from '@weldsuite/i18n/locales/en';
import type { PhotoSearch } from '../lib/photo-search';

const texts = en.weldphotos;
const state = vi.hoisted(() => {
  const readers = new Set<() => void>();
  const held = {
  photos: [] as unknown[],
  linked: undefined as unknown,
  list: {} as Record<string, unknown>,
  search: {} as Record<string, unknown>,
  readers,
  /** Changes the address, as every part of the page sees it. */
  go: (change: object) => {
    held.search = { ...held.search, ...change };
    for (const read of readers) read();
  },
  back: vi.fn(),
  navigate: vi.fn(),
  toastError: vi.fn(),
  fetchNextPage: vi.fn(),
  createAlbum: vi.fn(),
  updateAlbum: vi.fn(),
  mutate: vi.fn(),
  };
  return held;
});

vi.mock('sonner', () => ({ toast: { error: state.toastError, success: vi.fn() } }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english, language: 'en', format: (text: string) => text }) };
});
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<typeof import('@tanstack/react-router')>()),
  useRouter: () => ({ history: { back: state.back } }),
  useNavigate: () => state.navigate,
}));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => true }));
vi.mock('../lib/use-photo-search', async () => {
  const { useSyncExternalStore } = await import('react');
  const subscribe = (listener: () => void) => {
    state.readers.add(listener);
    return () => state.readers.delete(listener);
  };
  return { usePhotoSearch: () => ({ search: useSyncExternalStore(subscribe, () => state.search), set: state.go }) };
});
vi.mock('../upload-context', () => ({ usePhotoUpload: () => ({ canUpload: true, choose: vi.fn(), setDropAlbum: vi.fn() }) }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: vi.fn() }));
vi.mock('@/hooks/queries/use-settings-queries', () => ({ useWorkspaceMemberDirectory: () => ({ data: undefined }) }));
vi.mock('@/hooks/queries/use-photo-queries', () => {
  const mutation = { mutate: state.mutate, mutateAsync: vi.fn(), isPending: false };
  const album = { id: 'alb_1', name: 'Holiday', photoCount: 1, isMine: true, canAdd: true, access: 'private', people: [] };
  return {
    usePhotos: () => ({ photos: state.photos, isLoading: false, isError: false, hasNextPage: false, isFetchingNextPage: false, isFetchNextPageError: false, fetchNextPage: state.fetchNextPage, refetch: vi.fn(), ...state.list }),
    usePhoto: () => ({ data: state.linked }),
    usePhotoMonths: () => ({ data: [] }),
    usePhotoAlbums: () => ({ data: [album], isLoading: false }),
    usePhotoAlbum: () => ({ data: album, isLoading: false, error: null, refetch: vi.fn() }),
    usePhotoMutations: () => ({ favorite: mutation, trash: mutation, restore: mutation, purge: mutation, addToAlbum: mutation, removeFromAlbum: mutation }),
    useAlbumMutations: () => ({ create: { ...mutation, mutateAsync: state.createAlbum }, update: { ...mutation, mutateAsync: state.updateAlbum }, remove: mutation }),
  };
});

import { NewAlbumDialog } from './album-dialogs';
import { PhotoBrowser } from './photo-browser';
import AlbumPage from '../albums/album/page';
import PhotosPage from '../page';

const photo = (id: string): Photo =>
  ({ id, name: `${id}.jpg`, kind: 'image', mimeType: 'image/jpeg', url: `https://files.example/${id}`, thumbnailUrl: null, width: 400, height: 300, takenAt: '2026-12-01T10:00:00Z', createdAt: '2026-12-01T10:00:00Z', isFavorite: true, isMine: true, durationMs: null }) as unknown as Photo;

function browser(bar: ReactNode = null) {
  const ui = () => <PhotoBrowser filter={{ view: 'favorites' }} bar={bar} empty={{ title: 'Nothing here' }} />;
  const view = render(ui());
  return () => view.rerender(ui());
}
const address = () => state.search as PhotoSearch;

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(state, { photos: [photo('a'), photo('b'), photo('c')], linked: undefined, list: {}, search: {} });
  vi.stubGlobal('IntersectionObserver', class { observe = vi.fn(); disconnect = vi.fn(); });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the open photo', () => {
  it('stays open where it was when it leaves the list', () => {
    state.search = { photo: 'b' };
    const redraw = browser();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    // No longer a favourite: gone from the list, still on the screen.
    state.photos = [photo('a'), photo('c')];
    redraw();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'ArrowRight' });
    expect(address().photo).toBe('c');
  });

  it('opens a photo by its link that is not in the list', () => {
    Object.assign(state, { search: { photo: 'z' }, linked: photo('z') });
    browser();
    expect(within(screen.getByRole('dialog')).getAllByText('z.jpg').length + screen.queryAllByAltText('z.jpg').length).toBeGreaterThan(0);
  });

  it('goes on with the one beside it when it is put in the trash', async () => {
    state.search = { photo: 'c' };
    browser();
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: texts.actions.trash }));
    expect(state.mutate).toHaveBeenCalledWith(['c'], expect.anything());
    expect(address().photo).toBe('b');
  });

  it('closes when it was the only one', async () => {
    Object.assign(state, { photos: [photo('a')], search: { photo: 'a' } });
    browser();
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: texts.actions.trash }));
    expect(address().photo).toBeUndefined();
    expect(state.back).not.toHaveBeenCalled();
  });
});

describe('loading more', () => {
  it('asks again only by the button after a failure', async () => {
    state.list = { hasNextPage: true, isFetchNextPageError: true };
    browser();
    expect(state.fetchNextPage).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: en.common.actions.retry }));
    expect(state.fetchNextPage).toHaveBeenCalledOnce();
  });

  it('offers to try again when nothing loaded at all', () => {
    Object.assign(state, { photos: [], list: { isError: true } });
    browser();
    expect(screen.getByText(texts.errors.load)).toBeInTheDocument();
  });

  it('says so when there are no photos', () => {
    state.photos = [];
    browser();
    expect(screen.getByText('Nothing here')).toBeInTheDocument();
  });
});

describe('the search field', () => {
  it('puts what is typed in the address, and follows the address when it changes elsewhere', async () => {
    render(<PhotosPage />);
    const field = screen.getByRole('searchbox', { name: texts.toolbar.search });
    await userEvent.type(field, 'beach');
    await waitFor(() => expect(address().q).toBe('beach'));
    expect(field).toHaveValue('beach');
    // The menu's link to all photos.
    act(() => state.go({ q: undefined }));
    expect(field).toHaveValue('');
  });
});

describe('an album name that cannot be saved', () => {
  it('keeps the dialog of a new album open with what was typed', async () => {
    const onCreated = vi.fn();
    const onOpenChange = vi.fn();
    state.createAlbum.mockRejectedValueOnce(new Error('offline'));
    render(<NewAlbumDialog open onOpenChange={onOpenChange} onCreated={onCreated} />);
    const field = screen.getByLabelText(texts.album.name);
    await userEvent.type(field, 'Holiday{Enter}');
    await waitFor(() => expect(state.toastError).toHaveBeenCalledWith(texts.errors.save));
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(field).toHaveValue('Holiday');
    state.createAlbum.mockResolvedValueOnce({ id: 'alb_2' } as PhotoAlbum);
    await userEvent.type(field, '{Enter}');
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith({ id: 'alb_2' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('keeps the rename dialog open too', async () => {
    state.updateAlbum.mockRejectedValueOnce(new Error('offline'));
    render(<AlbumPage albumId="alb_1" />);
    await userEvent.click(screen.getByRole('button', { name: texts.album.more }));
    await userEvent.click(await screen.findByRole('menuitem', { name: texts.album.rename }));
    await userEvent.type(await screen.findByLabelText(texts.album.name), ' 2026{Enter}');
    await waitFor(() => expect(state.toastError).toHaveBeenCalledWith(texts.errors.save));
    expect(state.updateAlbum).toHaveBeenCalledWith({ id: 'alb_1', input: { name: 'Holiday 2026' } });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});
