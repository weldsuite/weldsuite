/**
 * VoIP call hooks — app-api `/api/calls` + `/api/call-intelligence/*`.
 *
 * W5 moved the remaining legacy `/crm/call-intelligence/*` calls onto app-api;
 * W5b removed the last two (hold/resume), which pointed at already-deleted
 * routes — see the note at the bottom of the file. This file is fully on
 * app-api.
 */

import { useQuery, useQueries, useInfiniteQuery, keepPreviousData, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  CONTACT_CALL_STATS_MAX_IDS,
  type ContactCallStats,
} from '@weldsuite/app-api-client/schemas/call-intelligence';
import { useAppApiClient } from '@/lib/api/use-app-api';
import type {
  VoipCall,
  CallFilters,
  VoipPhoneNumber,
  PaginatedResponse,
  SingleResponse,
} from '@/lib/api/domains/call-intelligence';
import type { Transcription } from '@/app/weldcall/[callId]/call-detail-client';
import { asText } from '@weldsuite/text';

export type { VoipCall, CallFilters, VoipPhoneNumber } from '@/lib/api/domains/call-intelligence';


// =============================================================================
// Helper
// =============================================================================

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

// =============================================================================
// Query Keys
// =============================================================================

const voipCallKeys = {
  all: ['crm', 'voip-calls'] as const,
  lists: () => [...voipCallKeys.all, 'list'] as const,
  list: (filters?: CallFilters) => [...voipCallKeys.lists(), filters] as const,
  detail: (id: string) => [...voipCallKeys.all, 'detail', id] as const,
  contactStats: (ids: string[]) => [...voipCallKeys.all, 'contact-stats', ids] as const,
  phoneNumbers: () => [...voipCallKeys.all, 'phone-numbers'] as const,
  voipConfigured: () => [...voipCallKeys.all, 'configured'] as const,
  transcription: (callId: string) => [...voipCallKeys.all, callId, 'transcription'] as const,
  transcriptionStatus: (callId: string) => [...voipCallKeys.all, callId, 'transcription-status'] as const,
  recording: (callId: string) => [...voipCallKeys.all, callId, 'recording'] as const,
};

/** A link that plays a call's recording, and when it stops working. */
export interface VoipCallRecordingLink {
  url: string;
  expiresAt: string;
}

/** `POST /api/calls/:id/recording/access`: a new link to the call's recording. */
export function useMintVoipCallRecordingLink() {
  const { getClient } = useAppApiClient();
  return async (callId: string): Promise<VoipCallRecordingLink> => {
    const client = await getClient();
    const res = await client.post<{ data: VoipCallRecordingLink }>(`/calls/${callId}/recording/access`, {});
    return res.data;
  };
}

/**
 * The link the call page plays a recording in WeldSuite's own storage from
 * (calls on LiveKit), minted when `enabled`. Links hold for an hour; the
 * player asks for a new one before that (`onRefreshRecordingUrl`).
 */
export function useVoipCallRecordingLink(callId: string, enabled: boolean) {
  const mint = useMintVoipCallRecordingLink();
  return useQuery({
    queryKey: voipCallKeys.recording(callId),
    queryFn: () => mint(callId),
    enabled: enabled && !!callId,
    staleTime: 20 * 60_000,
    retry: 1,
    // A link is a short-lived credential: never written to the persisted cache.
    meta: { persist: false },
  });
}

// =============================================================================
// Queries
// =============================================================================

export function useVoipCalls(filters?: CallFilters) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: voipCallKeys.list(filters),
    queryFn: async () => {
      const client = await getClient();
      const qs: Record<string, unknown> = { ...((filters ?? {}) as Record<string, unknown>) };
      if (qs.pageSize !== undefined) {
        qs.limit = qs.pageSize;
        delete qs.pageSize;
      }
      delete qs.page;
      const query = buildQueryString(qs);
      return client.get<PaginatedResponse<VoipCall>>(`/calls${query}`);
    },
  });
}

/** Rows per page of the call history; the next page loads while scrolling. */
const CALL_HISTORY_PAGE_SIZE = 50;

/**
 * The search as the server should get it. It matches the stored numbers, which
 * have no spaces or dashes, so a number typed the way it is shown
 * (`+31 6 1248 1735`) loses them.
 */
export function callSearchTerm(search: string): string {
  const typed = search.trim();
  return /^[\d\s()+./-]+$/.test(typed) ? typed.replace(/[^\d+]/g, '') : typed;
}

/** The workspace's calls, newest first, a page at a time; `search` runs on the server. */
export function useInfiniteVoipCalls(filters: Pick<CallFilters, 'search' | 'direction' | 'status'>) {
  const { getClient } = useAppApiClient();
  const query = { ...filters, search: callSearchTerm(filters.search ?? '') || undefined };
  return useInfiniteQuery({
    queryKey: [...voipCallKeys.lists(), 'infinite', query] as const,
    queryFn: async ({ pageParam }) => {
      const client = await getClient();
      const qs = buildQueryString({ ...query, limit: CALL_HISTORY_PAGE_SIZE, cursor: pageParam });
      return client.get<{ data: VoipCall[]; pagination: { hasMore: boolean; cursor: string | null } }>(`/calls${qs}`);
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.pagination.hasMore ? (last.pagination.cursor ?? undefined) : undefined),
    // The rows stay while the next search is on its way.
    placeholderData: keepPreviousData,
  });
}

export function useVoipCall(callId: string, enabled = true) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: voipCallKeys.detail(callId),
    queryFn: async () => {
      const client = await getClient();
      return client.get<SingleResponse<VoipCall>>(`/calls/${callId}`);
    },
    enabled: !!callId && enabled,
  });
}

/**
 * Per-person call stats (calls, inbound/outbound, total time, last call) for
 * people ids — call-api `GET /api/calls/contact-stats`. Takes the ids in
 * batches (one query each, e.g. one per loaded grid page) so loading the next
 * page doesn't refetch the ones already shown. Returns the stats by person id.
 */
export function useContactCallStats(idBatches: string[][]): Map<string, ContactCallStats> {
  const { getClient } = useAppApiClient();
  return useQueries({
    queries: idBatches
      .filter((ids) => ids.length > 0)
      .flatMap((ids) => {
        const chunks: string[][] = [];
        for (let i = 0; i < ids.length; i += CONTACT_CALL_STATS_MAX_IDS) {
          chunks.push(ids.slice(i, i + CONTACT_CALL_STATS_MAX_IDS));
        }
        return chunks;
      })
      .map((ids) => ({
        queryKey: voipCallKeys.contactStats(ids),
        queryFn: async () => {
          const client = await getClient();
          const res = await client.get<SingleResponse<ContactCallStats[]>>(
            `/calls/contact-stats?contactIds=${encodeURIComponent(ids.join(','))}`,
          );
          return res.data ?? [];
        },
        staleTime: 60_000,
      })),
    combine: statsById,
  });
}

// Module-level so useQueries can reuse the combined Map while results are unchanged.
function statsById(results: Array<{ data?: ContactCallStats[] }>): Map<string, ContactCallStats> {
  const byId = new Map<string, ContactCallStats>();
  for (const r of results) for (const s of r.data ?? []) byId.set(s.contactId, s);
  return byId;
}

export function useVoipPhoneNumbers() {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: voipCallKeys.phoneNumbers(),
    queryFn: async () => {
      const client = await getClient();
      return client.get<SingleResponse<VoipPhoneNumber[]>>('/call-intelligence/phone-numbers');
    },
  });
}

/**
 * "Does this workspace have a usable number?" — NOT the same question as
 * `useVoipConfigured` in `hooks/use-phone-numbers.ts`, which asks whether
 * Telnyx is wired up at the environment level.
 *
 * The legacy `/crm/voip-configured` route answered this by counting active
 * `voipPhoneNumbers` rows server-side. app-api has no such endpoint, so we run
 * the same count client-side off the canonical phone-number list. Keeping the
 * `{ configured }` return shape means the WeldCall gate needs no change.
 */
export function useVoipConfigured() {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: voipCallKeys.voipConfigured(),
    queryFn: async () => {
      const client = await getClient();
      const result = await client.get<SingleResponse<VoipPhoneNumber[]>>(
        '/call-intelligence/phone-numbers?status=active',
      );
      return { configured: (result.data ?? []).length > 0 };
    },
  });
}

export function useVoipCallTranscription(callId: string, enabled = true) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: voipCallKeys.transcription(callId),
    queryFn: async () => {
      const client = await getClient();
      return client.get<{ success: boolean; transcription: Transcription | null }>(
        `/call-intelligence/calls/${callId}/transcription`,
      );
    },
    enabled: !!callId && enabled,
  });
}

/** `PUT /api/calls/:id`: links a call to a WeldCRM person or company. */
export function useLinkVoipCall() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ callId, ...links }: { callId: string; contactId?: string; customerId?: string }) => {
      const client = await getClient();
      return client.put<unknown>(`/calls/${callId}`, links);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: voipCallKeys.all });
    },
  });
}

export function useDeleteVoipCall() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (callId: string) => {
      const client = await getClient();
      return client.delete<Record<string, never>>(`/calls/${callId}`);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: voipCallKeys.all });
    },
  });
}
/**
 * Asks for a call's transcription (`POST .../transcription`): the recording in
 * WeldSuite's storage through the install's AI. Where the server records no
 * calls it answers 503, so the call page offers it only where the
 * `call-transcription` edition feature is available.
 */
export function useTranscribeVoipCall() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ callId, language }: { callId: string; language?: string }) => {
      const client = await getClient();
      return client.post<unknown>(`/call-intelligence/calls/${callId}/transcription`, { language });
    },
    onSuccess: (_data, variables) => {
      qc.invalidateQueries({ queryKey: voipCallKeys.transcription(variables.callId) });
      qc.invalidateQueries({ queryKey: voipCallKeys.transcriptionStatus(variables.callId) });
    },
  });
}

// In-call hold/resume is intentionally absent: `/crm/call-intelligence/{hold,
// resume}` are already deleted from api-worker (404 today) and were never ported
// to app-api. The two hooks that wrapped them were private and unreferenced, so
// they generated no traffic and nothing rendered them. Landing hold/resume means
// building the app-api routes first, then re-adding hooks against them.
