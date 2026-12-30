/**
 * The WeldCRM Inbox (`/api/crm-signals`). Everything lives under
 * `crmSignalKeys.all`, which `platformSyncMap` invalidates for `crm_signal`
 * events, so a colleague's click and a new signal show up by themselves.
 */

import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isApiError } from '@weldsuite/api-client';
import { useCanAny } from '@weldsuite/permissions/react';
import type { CrmSignalAction, CrmSignalRuleInput, ListCrmSignalsQuery } from '@weldsuite/app-api-client/schemas/crm-signals';
import { useIdleAwareRefetchInterval } from '@/hooks/use-user-idle';
import { useAppApi } from '@/lib/api/use-app-api';

/** A safety net under the live updates. */
const COUNT_POLL_MS = 5 * 60_000;

export const crmSignalKeys = {
  all: ['crm-signals'] as const,
  list: (query: ListCrmSignalsQuery) => [...crmSignalKeys.all, 'list', query] as const,
  count: () => [...crmSignalKeys.all, 'count'] as const,
  rules: () => [...crmSignalKeys.all, 'rules'] as const,
  preview: (rule: CrmSignalRuleInput | null) => [...crmSignalKeys.all, 'rule-preview', rule] as const,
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

/** The workspace's own rules for the Inbox. */
export function useCrmSignalRules() {
  const { crmSignals } = useAppApi();
  return useQuery({
    queryKey: crmSignalKeys.rules(),
    queryFn: () => crmSignals.rules.list(),
    select: (res) => res.data,
  });
}

/** How many records a rule would be about now; `null` while it isn't complete. */
export function useCrmSignalRulePreview(rule: CrmSignalRuleInput | null) {
  const { crmSignals } = useAppApi();
  return useQuery({
    queryKey: crmSignalKeys.preview(rule),
    queryFn: () => crmSignals.rules.preview(rule as CrmSignalRuleInput),
    select: (res) => res.data,
    enabled: rule !== null,
    placeholderData: keepPreviousData,
    retry: false,
  });
}

/** Adds a rule, or saves the one with `id`. */
export function useSaveCrmSignalRule() {
  const { crmSignals } = useAppApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, rule }: { id?: string; rule: CrmSignalRuleInput }) =>
      id ? crmSignals.rules.update(id, rule) : crmSignals.rules.create(rule),
    onSettled: () => queryClient.invalidateQueries({ queryKey: crmSignalKeys.all }),
  });
}

export function useDeleteCrmSignalRule() {
  const { crmSignals } = useAppApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => crmSignals.rules.remove(id),
    onSettled: () => queryClient.invalidateQueries({ queryKey: crmSignalKeys.all }),
  });
}
