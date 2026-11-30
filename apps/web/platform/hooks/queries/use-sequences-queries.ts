/**
 * TanStack Query hooks for the Sequences feature, backed by `apps/workers/app-api`
 * at `/api/sequences/*` and `/api/customer-sequences/:customerId`.
 *
 * The legacy api-worker `/crm/sequences/*` surface was retired during the
 * companies/people refactor (see apps/api-worker/src/routes/crm/index.ts:353).
 * Workflow-engine actions (enroll, launch, start, pause/resume) dispatch
 * via app-api now, which talks to api-worker's EXECUTE_SEQUENCE workflow
 * runtime via the cross-worker binding configured in app-api/wrangler.toml.
 */

import { useQuery, useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useAppApiClient } from '@/lib/api/use-app-api';
import type {
  SequenceSummary,
  SequenceDetail,
  SequenceEnrollment,
  SequenceEnrollmentFilters,
  EnrollSequenceResult,
  CursorPaginatedResponse,
  SingleResponse,
} from '@/lib/api/domains/weldcrm';
import { fetchAllPages } from '@/lib/api/cursor-paging';
import { useIdleAwareRefetchInterval } from '@/hooks/use-user-idle';
import { asText } from '@weldsuite/text';
import { workflowEditorKeys } from '@/hooks/use-workflow-editor-data';

export type {
  SequenceSummary,
  SequenceDetail,
  SequenceEnrollment,
  
} from '@/lib/api/domains/weldcrm';

function buildQueryString(params: Record<string, unknown>): string {
  const queryParams = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      queryParams.set(key, asText(value));
    }
  }
  const query = queryParams.toString();
  return query ? `?${query}` : '';
}

export const sequenceKeys = {
  all: ['sequences'] as const,
  lists: () => [...sequenceKeys.all, 'list'] as const,
  list: (filters?: Record<string, unknown>) => [...sequenceKeys.lists(), filters] as const,
  detail: (id: string) => [...sequenceKeys.all, 'detail', id] as const,
  /** Prefix of every enrollments query of a sequence (any page, search or status): invalidate this. */
  enrollmentsAll: (sequenceId: string) => [...sequenceKeys.all, sequenceId, 'enrollments'] as const,
  enrollments: (sequenceId: string, filters?: Record<string, unknown>) =>
    [...sequenceKeys.enrollmentsAll(sequenceId), filters ?? {}] as const,
  customerSequences: (customerId: string) =>
    [...sequenceKeys.all, 'customer', customerId] as const,
};

/** What a change to one sequence's people or run state makes stale: its People tab, its detail and every list. */
export function invalidateSequence(qc: QueryClient, sequenceId: string) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: sequenceKeys.enrollmentsAll(sequenceId) }),
    qc.invalidateQueries({ queryKey: sequenceKeys.detail(sequenceId) }),
    qc.invalidateQueries({ queryKey: sequenceKeys.lists() }),
  ]);
}

/** One page of sequences (`limit` default 50, max 100). */
export function useSequences(filters?: { limit?: number; cursor?: string; search?: string }) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: sequenceKeys.list(filters),
    queryFn: async () => {
      const client = await getClient();
      const query = buildQueryString((filters ?? {}) as Record<string, unknown>);
      return client.get<CursorPaginatedResponse<SequenceSummary>>(`/sequences${query}`);
    },
  });
}

const ALL_SEQUENCES_PAGE_SIZE = 100;

/**
 * Every sequence of the workspace, loaded page by page (the API caps a page at
 * 100), for the list screen that searches and filters on the client.
 */
export function useAllSequences() {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: [...sequenceKeys.lists(), 'all'] as const,
    queryFn: async (): Promise<CursorPaginatedResponse<SequenceSummary>> => {
      const client = await getClient();
      const { data, totalCount } = await fetchAllPages<SequenceSummary>((cursor) => {
        const query = buildQueryString({ limit: ALL_SEQUENCES_PAGE_SIZE, cursor });
        return client.get<CursorPaginatedResponse<SequenceSummary>>(`/sequences${query}`);
      });
      return { data, pagination: { totalCount, hasMore: false, cursor: null } };
    },
  });
}

export function useSequence(id: string, enabled = true) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: sequenceKeys.detail(id),
    queryFn: async () => {
      const client = await getClient();
      return client.get<SingleResponse<SequenceDetail>>(`/sequences/${id}`);
    },
    enabled: !!id && enabled,
  });
}

/** How often the People tab refreshes while the sequence is running, to show the run's progress. */
const ENROLLMENTS_POLL_MS = 15_000;

/**
 * One page of a sequence's people. `poll` refetches on an interval (paused while
 * the user is idle) so a running sequence's progress shows up without a reload.
 */
export function useSequenceEnrollments(
  sequenceId: string,
  filters?: SequenceEnrollmentFilters,
  options: { poll?: boolean } = {},
) {
  const { getClient } = useAppApiClient();
  const queryKey = sequenceKeys.enrollments(sequenceId, filters as Record<string, unknown> | undefined);
  const refetchInterval = useIdleAwareRefetchInterval(queryKey, ENROLLMENTS_POLL_MS, {
    active: !!options.poll && !!sequenceId,
  });
  return useQuery({
    queryKey,
    queryFn: async () => {
      const client = await getClient();
      const query = buildQueryString((filters ?? {}) as Record<string, unknown>);
      return client.get<CursorPaginatedResponse<SequenceEnrollment>>(
        `/sequences/${sequenceId}/enrollments${query}`,
      );
    },
    enabled: !!sequenceId,
    refetchInterval,
    // Keep the rows on screen while the next page or filter loads.
    placeholderData: (previous) => previous,
  });
}
export function useEnrollCustomers() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      sequenceId,
      personIds,
    }: {
      sequenceId: string;
      personIds: string[];
    }) => {
      const client = await getClient();
      return client.post<SingleResponse<EnrollSequenceResult>>(
        `/sequences/${sequenceId}/enroll`,
        { personIds },
      );
    },
    onSuccess: (_data, variables) => invalidateSequence(qc, variables.sequenceId),
  });
}

export function usePauseEnrollment() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ sequenceId, enrollmentId }: { sequenceId: string; enrollmentId: string }) => {
      const client = await getClient();
      return client.patch<SingleResponse<{ paused: boolean }>>(
        `/sequences/${sequenceId}/enrollments/${enrollmentId}/pause`,
        {},
      );
    },
    onSuccess: (_data, variables) => invalidateSequence(qc, variables.sequenceId),
  });
}

export function useResumeEnrollment() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ sequenceId, enrollmentId }: { sequenceId: string; enrollmentId: string }) => {
      const client = await getClient();
      return client.patch<SingleResponse<{ resumed: boolean }>>(
        `/sequences/${sequenceId}/enrollments/${enrollmentId}/resume`,
        {},
      );
    },
    onSuccess: (_data, variables) => invalidateSequence(qc, variables.sequenceId),
  });
}

export function useUnenrollCustomer() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ sequenceId, enrollmentId }: { sequenceId: string; enrollmentId: string }) => {
      const client = await getClient();
      await client.delete<void>(`/sequences/enrollments/${enrollmentId}`);
      return { sequenceId, enrollmentId };
    },
    onSuccess: (_data, variables) => invalidateSequence(qc, variables.sequenceId),
  });
}

/**
 * Launch a draft sequence — flips workflow status to active, converts every
 * pending enrollment to active, and triggers EXECUTE_SEQUENCE for each.
 */
export function useLaunchSequence() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (sequenceId: string) => {
      const client = await getClient();
      return client.post<SingleResponse<{ activated: number }>>(
        `/sequences/${sequenceId}/launch`,
        {},
      );
    },
    onSuccess: (_data, sequenceId) => {
      void invalidateSequence(qc, sequenceId);
      qc.invalidateQueries({ queryKey: workflowEditorKeys.all });
    },
  });
}

/**
 * Re-trigger workflow execution for every active enrollment that has no live
 * executionId. Idempotent — already-running enrollments are skipped.
 */
export function useStartSequence() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (sequenceId: string) => {
      const client = await getClient();
      return client.post<SingleResponse<{ triggered: number }>>(
        `/sequences/${sequenceId}/start`,
        {},
      );
    },
    onSuccess: (_data, sequenceId) => invalidateSequence(qc, sequenceId),
  });
}

/**
 * Resume a paused sequence — flips workflow status back to active and starts
 * every pending enrollment (and any active one that never got a run). Use this,
 * not `useStartSequence`, for the editor's Resume button: `start` leaves the
 * sequence paused.
 */
export function useResumeSequence() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (sequenceId: string) => {
      const client = await getClient();
      return client.post<SingleResponse<{ resumed: boolean; activated: number }>>(
        `/sequences/${sequenceId}/resume`,
        {},
      );
    },
    onSuccess: (_data, sequenceId) => {
      void invalidateSequence(qc, sequenceId);
      qc.invalidateQueries({ queryKey: workflowEditorKeys.all });
    },
  });
}

/**
 * Pause a running sequence: flips the workflow to paused (409 unless it is
 * active). People keep their status; the run engine holds them until the
 * sequence is resumed. Only a person paused on their own stays paused then.
 */
export function usePauseSequence() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (sequenceId: string) => {
      const client = await getClient();
      return client.post<SingleResponse<{ paused: boolean }>>(
        `/sequences/${sequenceId}/pause`,
        {},
      );
    },
    onSuccess: (_data, sequenceId) => {
      void invalidateSequence(qc, sequenceId);
      qc.invalidateQueries({ queryKey: workflowEditorKeys.all });
    },
  });
}
