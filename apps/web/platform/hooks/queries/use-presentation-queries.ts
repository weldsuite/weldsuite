/**
 * WeldSlides server state: a deck's record, its versions, its publication,
 * the workspace's templates, the brand kit and the app's settings. Keys start
 * with `['weldslides', …]` and `['brand-kit']`, which the realtime sync map
 * invalidates on the `presentation*` and `brand_kit` entity events.
 */

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isApiError } from '@weldsuite/api-client';
import type { BrandKitInput, PutPublicationInput } from '@weldsuite/app-api-client/schemas/presentations';
import { useAppApi, useAppApiClient } from '@/lib/api/use-app-api';
import { useWorkspaceId } from '@/contexts/workspace-context';

export const slidesQueryKey = ['weldslides'] as const;
export const brandKitQueryKey = ['brand-kit'] as const;

export const slidesKeys = {
  all: slidesQueryKey,
  list: (scope: string | null) => [...slidesQueryKey, 'list', scope] as const,
  deck: (id: string) => [...slidesQueryKey, 'deck', id] as const,
  versions: (id: string) => [...slidesQueryKey, 'versions', id] as const,
  publication: (id: string) => [...slidesQueryKey, 'publication', id] as const,
  templates: (scope: string | null) => [...slidesQueryKey, 'templates', scope] as const,
  settings: () => [...slidesQueryKey, 'settings'] as const,
};

const VERSIONS_PAGE = 30;

/** A deck's record (name, role, publication); 404 and 403 are not retried. */
export function usePresentationRecord(id: string) {
  const { presentations } = useAppApi();
  return useQuery({
    queryKey: slidesKeys.deck(id),
    queryFn: async () => (await presentations.get(id)).data,
    retry: (count, err) => !(isApiError(err) && (err.status === 404 || err.status === 403)) && count < 3,
  });
}

/** The workspace's decks offered as templates. */
export function useWorkspaceTemplates() {
  const { presentations } = useAppApi();
  const workspaceId = useWorkspaceId();
  return useQuery({
    queryKey: slidesKeys.templates(workspaceId),
    queryFn: async () => (await presentations.list({ templates: true, limit: 50 })).data,
    enabled: !!workspaceId,
  });
}

export function usePresentationVersions(id: string) {
  const { presentations } = useAppApi();
  return useInfiniteQuery({
    queryKey: slidesKeys.versions(id),
    queryFn: ({ pageParam }) => presentations.versions(id, { limit: VERSIONS_PAGE, ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: '',
    getNextPageParam: (last) => (last.pagination?.hasMore ? (last.pagination.cursor ?? undefined) : undefined),
  });
}

export function usePresentationVersionMutations(id: string) {
  const { presentations } = useAppApi();
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: slidesKeys.versions(id) });
  const create = useMutation({ mutationFn: (name: string) => presentations.createVersion(id, { name }), onSuccess: invalidate });
  const rename = useMutation({
    mutationFn: ({ versionId, name }: { versionId: string; name: string }) => presentations.renameVersion(id, versionId, { name }),
    onSuccess: invalidate,
  });
  const restore = useMutation({ mutationFn: (versionId: string) => presentations.restoreVersion(id, versionId), onSuccess: invalidate });
  return { create, rename, restore };
}

export function usePublication(id: string, enabled = true) {
  const { presentations } = useAppApi();
  return useQuery({
    queryKey: slidesKeys.publication(id),
    queryFn: async () => (await presentations.publication(id)).data,
    enabled,
  });
}

export function usePublicationMutations(id: string) {
  const { presentations } = useAppApi();
  const queryClient = useQueryClient();
  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: slidesKeys.publication(id) });
    void queryClient.invalidateQueries({ queryKey: slidesKeys.deck(id) });
    void queryClient.invalidateQueries({ queryKey: [...slidesQueryKey, 'list'] });
  };
  const publish = useMutation({ mutationFn: (input: PutPublicationInput) => presentations.publish(id, input), onSuccess: invalidate });
  const unpublish = useMutation({ mutationFn: () => presentations.unpublish(id), onSuccess: invalidate });
  return { publish, unpublish };
}

// ---------------------------------------------------------------- brand kit

export function useBrandKit() {
  const { brandKit } = useAppApi();
  return useQuery({
    queryKey: brandKitQueryKey,
    queryFn: async () => (await brandKit.get()).data,
  });
}

export function useBrandKitMutations() {
  const { brandKit } = useAppApi();
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: brandKitQueryKey });
  const save = useMutation({ mutationFn: (input: BrandKitInput) => brandKit.put(input), onSuccess: invalidate });
  const remove = useMutation({ mutationFn: () => brandKit.remove(), onSuccess: invalidate });
  return { save, remove };
}

// ---------------------------------------------------------------- app settings

/** Settings → Apps → WeldSlides: the workspace's policy and defaults for decks. */
export interface SlidesWorkspaceSettings {
  defaultWidth: number;
  defaultHeight: number;
  /** Template id new decks start from; empty for the plain default. */
  defaultTheme: string;
  allowPublicLinks: boolean;
  allowAnonymousAudiences: boolean;
  /** Most people in one audience (0 for no limit). */
  audienceLimit: number;
}

export const DEFAULT_SLIDES_SETTINGS: SlidesWorkspaceSettings = {
  defaultWidth: 960,
  defaultHeight: 540,
  defaultTheme: '',
  allowPublicLinks: true,
  allowAnonymousAudiences: true,
  audienceLimit: 0,
};

const SETTINGS_PATH = '/presentations/settings';

export function useSlidesSettings() {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: slidesKeys.settings(),
    queryFn: async () => {
      const client = await getClient();
      try {
        const res = await client.get<{ data: Partial<SlidesWorkspaceSettings> | null }>(SETTINGS_PATH);
        return { ...DEFAULT_SLIDES_SETTINGS, ...(res.data ?? {}) };
      } catch (err) {
        // A backend without the route behaves as the defaults (both policies on).
        if (isApiError(err) && err.status === 404) return DEFAULT_SLIDES_SETTINGS;
        throw err;
      }
    },
  });
}

export function useUpdateSlidesSettings() {
  const { getClient } = useAppApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (patch: Partial<SlidesWorkspaceSettings>) => {
      const client = await getClient();
      const res = await client.put<{ data: SlidesWorkspaceSettings }>(SETTINGS_PATH, patch);
      return res.data;
    },
    onSuccess: (data) => queryClient.setQueryData(slidesKeys.settings(), { ...DEFAULT_SLIDES_SETTINGS, ...data }),
  });
}
