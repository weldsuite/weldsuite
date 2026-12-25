/**
 * WeldPhotos server state (`/api/photos`). Keys start with `['weldphotos', …]`,
 * which the realtime sync map invalidates on the `photo*` entity events.
 */

import { useMemo } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isApiError } from '@weldsuite/api-client';
import {
  PHOTO_IDS_MAX,
  type CreateAlbumInput,
  type PhotoFilter,
  type UpdateAlbumInput,
  type UpdatePhotoInput,
} from '@weldsuite/app-api-client/schemas/photos';
import { useAppApi } from '@/lib/api/use-app-api';
import { useWorkspaceId } from '@/contexts/workspace-context';

export const photoKeys = {
  all: ['weldphotos'] as const,
  list: (scope: string | null, filter: PhotoFilter, month?: string) => [...photoKeys.all, 'list', scope, filter, month ?? null] as const,
  months: (scope: string | null, filter: PhotoFilter) => [...photoKeys.all, 'months', scope, filter] as const,
  photo: (id: string) => [...photoKeys.all, 'photo', id] as const,
  albums: (scope: string | null) => [...photoKeys.all, 'albums', scope] as const,
  album: (id: string) => [...photoKeys.all, 'album', id] as const,
};

const PAGE = 100;

/** Not there, or not theirs to see: asking again changes nothing. */
const isGone = (error: unknown) => isApiError(error) && (error.status === 404 || error.status === 403);
const retryUnlessGone = (count: number, error: unknown) => !isGone(error) && count < 3;

/** The photos of a view, newest first; from the end of `month` when given. */
export function usePhotos(filter: PhotoFilter, month?: string) {
  const { photos } = useAppApi();
  const workspaceId = useWorkspaceId();
  const query = useInfiniteQuery({
    queryKey: photoKeys.list(workspaceId, filter, month),
    queryFn: ({ pageParam }) => photos.list({ ...filter, limit: PAGE, ...(pageParam ? { cursor: pageParam } : { month }) }),
    initialPageParam: '',
    getNextPageParam: (last) => (last.pagination.hasMore ? (last.pagination.cursor ?? undefined) : undefined),
    enabled: !!workspaceId,
    retry: retryUnlessGone,
  });
  const loaded = useMemo(() => query.data?.pages.flatMap((page) => page.data) ?? [], [query.data]);
  return { ...query, photos: loaded };
}

/** How many photos each month of a view holds. */
export function usePhotoMonths(filter: PhotoFilter, enabled = true) {
  const { photos } = useAppApi();
  const workspaceId = useWorkspaceId();
  return useQuery({
    queryKey: photoKeys.months(workspaceId, filter),
    queryFn: async () => (await photos.months(filter)).data,
    enabled: enabled && !!workspaceId,
    retry: retryUnlessGone,
  });
}

/** One photo, for a link to one that isn't loaded. */
export function usePhoto(id: string | undefined, enabled = true) {
  const { photos } = useAppApi();
  return useQuery({
    queryKey: photoKeys.photo(id ?? ''),
    queryFn: async () => (await photos.get(id ?? '')).data,
    enabled: enabled && !!id,
    retry: retryUnlessGone,
  });
}

export function usePhotoAlbums(enabled = true) {
  const { photos } = useAppApi();
  const workspaceId = useWorkspaceId();
  return useQuery({
    queryKey: photoKeys.albums(workspaceId),
    queryFn: async () => (await photos.albums()).data,
    enabled: enabled && !!workspaceId,
  });
}

export function usePhotoAlbum(id: string) {
  const { photos } = useAppApi();
  return useQuery({
    queryKey: photoKeys.album(id),
    queryFn: async () => (await photos.album(id)).data,
    retry: retryUnlessGone,
  });
}

/** `ids` in the portions a request takes, one after another; the ids that changed. */
export async function inPortions(ids: readonly string[], run: (portion: string[]) => Promise<{ data: { ids: string[] } }>): Promise<string[]> {
  const changed: string[] = [];
  for (let at = 0; at < ids.length; at += PHOTO_IDS_MAX) {
    changed.push(...(await run(ids.slice(at, at + PHOTO_IDS_MAX))).data.ids);
  }
  return changed;
}

interface AlbumPhotos {
  albumId: string;
  ids: readonly string[];
}

/** Everything that changes photos. Each refreshes what is on the screen. */
export function usePhotoMutations() {
  const { photos } = useAppApi();
  const queryClient = useQueryClient();
  // Also after a failure: some portions may have been done.
  const onSettled = () => queryClient.invalidateQueries({ queryKey: photoKeys.all });
  return {
    update: useMutation({ mutationFn: ({ id, input }: { id: string; input: UpdatePhotoInput }) => photos.update(id, input), onSettled }),
    favorite: useMutation({
      mutationFn: ({ ids, favorite }: { ids: readonly string[]; favorite: boolean }) => inPortions(ids, (portion) => photos.favorite(portion, favorite)),
      onSettled,
    }),
    trash: useMutation({ mutationFn: (ids: readonly string[]) => inPortions(ids, photos.trash), onSettled }),
    restore: useMutation({ mutationFn: (ids: readonly string[]) => inPortions(ids, photos.restore), onSettled }),
    purge: useMutation({ mutationFn: (ids: readonly string[]) => inPortions(ids, photos.purge), onSettled }),
    /** Purges page after page until the trash is empty. */
    emptyTrash: useMutation({
      mutationFn: async () => {
        for (;;) {
          const page = await photos.list({ view: 'trash', limit: PHOTO_IDS_MAX });
          if (page.data.length === 0) return;
          const { ids } = (await photos.purge(page.data.map((photo) => photo.id))).data;
          // Nothing went: don't ask for the same page for ever.
          if (ids.length === 0) return;
        }
      },
      onSettled,
    }),
    addToAlbum: useMutation({ mutationFn: ({ albumId, ids }: AlbumPhotos) => inPortions(ids, (portion) => photos.addToAlbum(albumId, portion)), onSettled }),
    removeFromAlbum: useMutation({
      mutationFn: ({ albumId, ids }: AlbumPhotos) => inPortions(ids, (portion) => photos.removeFromAlbum(albumId, portion)),
      onSettled,
    }),
  };
}

export function useAlbumMutations() {
  const { photos } = useAppApi();
  const queryClient = useQueryClient();
  const onSettled = () => queryClient.invalidateQueries({ queryKey: photoKeys.all });
  return {
    create: useMutation({ mutationFn: async (input: CreateAlbumInput) => (await photos.createAlbum(input)).data, onSettled }),
    update: useMutation({ mutationFn: ({ id, input }: { id: string; input: UpdateAlbumInput }) => photos.updateAlbum(id, input), onSettled }),
    remove: useMutation({ mutationFn: (id: string) => photos.removeAlbum(id), onSettled }),
  };
}
