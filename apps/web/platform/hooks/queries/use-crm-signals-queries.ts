/**
 * The WeldCRM Inbox (`/api/crm-signals`). Everything lives under
 * `crmSignalKeys.all`, which `platformSyncMap` invalidates for `crm_signal`
 * events, so a colleague's click and a new signal show up by themselves.
 */

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isApiError } from '@weldsuite/api-client';
import { useCanAny } from '@weldsuite/permissions/react';
import type { CrmSignalAction, ListCrmSignalsQuery } from '@weldsuite/app-api-client/schemas/crm-signals';
import { useIdleAwareRefetchInterval } from '@/hooks/use-user-idle';
import { useAppApi } from '@/lib/api/use-app-api';

/** A safety net under the live updates. */
const COUNT_POLL_MS = 5 * 60_000;

export const crmSignalKeys = {
  all: ['crm-signals'] as const,
  list: (query: ListCrmSignalsQuery) => [...crmSignalKeys.all, 'list', query] as const,
  count: () => [...crmSignalKeys.all, 'count'] as const,
};

export function useCrmSignals(query: ListCrmSignalsQuery) {
  const { crmSignals } = useAppApi();
  return useInfiniteQuery({
    queryKey: crmSignalKeys.list(query),
    queryFn: ({ pageParam }) => crmSignals.list({ ...query, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.pagination?.hasMore ? (last.pagination.cursor ?? undefined) : undefined),
  });
}

/** How many signals are open, for the sidebar; 0 while loading or without access. */
export function useCrmSignalsCount(enabled: boolean): number {
  const { crmSignals } = useAppApi();
  const active = useCanAny(['companies:read', 'people:read']) && enabled;
  const refetchInterval = useIdleAwareRefetchInterval(crmSignalKeys.count(), COUNT_POLL_MS, { active });
  const { data } = useQuery({
    queryKey: crmSignalKeys.count(),
    queryFn: () => crmSignals.count(),
    select: (res) => res.data.open,
    enabled: active,
    refetchInterval,
  });
  return data ?? 0;
}

/** A signal a colleague handled first: the list is what was out of date. */
export function isSignalTaken(error: unknown): boolean {
  return isApiError(error) && error.status === 409;
}

export type CrmSignalStep =
  | { id: string; step: 'act'; action: CrmSignalAction }
  | { id: string; step: 'dismiss' | 'mute' | 'reopen' }
  | { id: string; step: 'snooze'; until: string };

/** Acts on, dismisses, snoozes, mutes or reopens a signal. */
export function useHandleCrmSignal() {
  const { crmSignals } = useAppApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CrmSignalStep) => {
      switch (input.step) {
        case 'act':
          return crmSignals.act(input.id, input.action);
        case 'snooze':
          return crmSignals.snooze(input.id, input.until);
        case 'dismiss':
          return crmSignals.dismiss(input.id);
        case 'mute':
          return crmSignals.mute(input.id);
        case 'reopen':
          return crmSignals.reopen(input.id);
      }
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: crmSignalKeys.all }),
  });
}
