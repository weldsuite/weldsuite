/**
 * WeldSlides presenting: a deck's snapshot for showing it, starting and
 * steering a show (position, polls, end), a show's results and the list of
 * shows. The editor's own keys live in `app/weldslides/store/use-slide-store.ts`;
 * these sit under the same `weldslides` prefix so the `presentation` entity
 * event refreshes them too.
 */

import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Presentation, type PresentationSnapshot } from '@weldsuite/slides-engine';
import type { StartShowInput, UpdateShowInput } from '@weldsuite/app-api-client/schemas/presentations';
import { isApiError } from '@weldsuite/api-client';
import { useAppApi } from '@/lib/api/use-app-api';

const root = ['weldslides'] as const;

export const presentationShowKeys = {
  snapshot: (presentationId: string) => [...root, 'show-snapshot', presentationId] as const,
  published: (presentationId: string) => [...root, 'published-deck', presentationId] as const,
  list: (presentationId: string) => [...root, 'shows', presentationId] as const,
  show: (showId: string) => [...root, 'show', showId] as const,
  results: (showId: string) => [...root, 'show-results', showId] as const,
};

/** A deck as a read-only `Presentation` for playing it, from the room's current snapshot. */
export function usePresentationSnapshot(presentationId: string, enabled = true) {
  const { presentations } = useAppApi();
  const query = useQuery({
    queryKey: presentationShowKeys.snapshot(presentationId),
    enabled: enabled && !!presentationId,
    // A show plays the deck as it was when it started; edits come in with a new load.
    staleTime: Infinity,
    gcTime: 5 * 60_000,
    retry: (count, err) => !(isApiError(err) && (err.status === 404 || err.status === 403)) && count < 2,
    queryFn: async () => {
      const { data } = await presentations.snapshot<PresentationSnapshot>(presentationId);
      return data;
    },
  });
  const presentation = useMemo(() => (query.data ? Presentation.fromSnapshot(query.data.snapshot) : null), [query.data]);
  return { ...query, presentation, revision: query.data?.revision ?? 0 };
}

/**
 * A published deck as a read-only `Presentation`, from the publication's
 * audience snapshot: any member may view it, Drive access or not. A deck that
 * is not published (or no longer) is a 404.
 */
export function usePublishedDeck(presentationId: string) {
  const { presentations } = useAppApi();
  const query = useQuery({
    queryKey: presentationShowKeys.published(presentationId),
    enabled: !!presentationId,
    retry: (count, err) => !(isApiError(err) && (err.status === 404 || err.status === 403)) && count < 2,
    queryFn: async () => (await presentations.publicationDeck<PresentationSnapshot>(presentationId)).data,
  });
  const presentation = useMemo(() => (query.data ? Presentation.fromSnapshot(query.data.presentation) : null), [query.data]);
  return { ...query, presentation, revision: query.data?.revision ?? 0, title: query.data?.title ?? null };
}

export function usePresentationRecord(presentationId: string, enabled = true) {
  const { presentations } = useAppApi();
  return useQuery({
    queryKey: [...root, 'show-record', presentationId],
    enabled: enabled && !!presentationId,
    queryFn: async () => (await presentations.get(presentationId)).data,
    retry: (count, err) => !(isApiError(err) && (err.status === 404 || err.status === 403)) && count < 2,
  });
}

export function useShow(showId: string | null | undefined) {
  const { presentations } = useAppApi();
  return useQuery({
    queryKey: presentationShowKeys.show(showId ?? ''),
    enabled: !!showId,
    queryFn: async () => (await presentations.show(showId!)).data,
  });
}

export function usePresentationShows(presentationId: string) {
  const { presentations } = useAppApi();
  return useQuery({
    queryKey: presentationShowKeys.list(presentationId),
    enabled: !!presentationId,
    queryFn: async () => (await presentations.shows(presentationId)).data,
  });
}

export function useShowResults(showId: string, options: { live?: boolean } = {}) {
  const { presentations } = useAppApi();
  return useQuery({
    queryKey: presentationShowKeys.results(showId),
    enabled: !!showId,
    // A live show's totals also arrive on its socket; this catches up after a gap.
    refetchInterval: options.live ? 15_000 : false,
    queryFn: async () => (await presentations.showResults(showId)).data,
  });
}

export function useStartShow(presentationId: string) {
  const { presentations } = useAppApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: StartShowInput) => (await presentations.startShow(presentationId, input)).data,
    onSuccess: (show) => {
      queryClient.setQueryData(presentationShowKeys.show(show.id), show);
      void queryClient.invalidateQueries({ queryKey: presentationShowKeys.list(presentationId) });
    },
  });
}

/** Moves a show, opens or closes a poll, shows its results, or ends it. */
export function useUpdateShow() {
  const { presentations } = useAppApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ showId, input }: { showId: string; input: UpdateShowInput }) => (await presentations.updateShow(showId, input)).data,
    onSuccess: (show) => {
      queryClient.setQueryData(presentationShowKeys.show(show.id), show);
      if (show.status === 'ended') {
        void queryClient.invalidateQueries({ queryKey: presentationShowKeys.list(show.presentationId) });
        void queryClient.invalidateQueries({ queryKey: presentationShowKeys.results(show.id) });
      }
    },
  });
}

/** The decks the person can open, for pickers (presenting in a call). */
export function usePresentationPicker(search: string, enabled = true) {
  const { presentations } = useAppApi();
  const term = search.trim();
  return useQuery({
    queryKey: [...root, 'picker', term],
    enabled,
    queryFn: async () => (await presentations.list({ search: term || undefined, limit: 50 })).data,
  });
}
