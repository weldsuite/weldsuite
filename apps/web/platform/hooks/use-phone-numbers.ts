/**
 * Phone-number hooks — app-api `/api/telephony/*` + `/api/call-intelligence/*`.
 * Buying a number and its verification: `hooks/queries/use-phone-number-registration-queries.ts`.
 *
 * Migrated off the legacy api-worker (`/api/settings/telephony/*`,
 * `/api/crm/call-intelligence/*`) in W5. app-api wraps every payload in
 * `{ data: T }`; each hook unwraps it so callers keep their previous contract.
 */

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAppApiClient } from '@/lib/api/use-app-api';
import type { VoipPhoneNumber } from '@/lib/api/domains/call-intelligence';

/** app-api single envelope. */
interface Envelope<T> {
  data: T;
}

export const phoneNumberKeys = {
  all: ['phone-numbers'] as const,
  list: () => [...phoneNumberKeys.all, 'list'] as const,
  voipConfigured: () => [...phoneNumberKeys.all, 'voip-configured'] as const,
};

// =============================================================================
// Queries
// =============================================================================

/**
 * Phone numbers. The list surface lives on `/call-intelligence`; the mutation
 * surface (which also touches billing) lives on `/telephony`.
 */
export function usePhoneNumbers() {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: phoneNumberKeys.list(),
    queryFn: async () => {
      const client = await getClient();
      const result = await client.get<Envelope<VoipPhoneNumber[]>>('/call-intelligence/phone-numbers');
      return result.data || [];
    },
  });
}

export function useVoipConfigured() {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: phoneNumberKeys.voipConfigured(),
    queryFn: async () => {
      const client = await getClient();
      const result = await client.get<Envelope<{ configured: boolean }>>('/telephony/configured');
      return result.data?.configured ?? false;
    },
  });
}

// =============================================================================
// Mutations
// =============================================================================

/**
 * Update a phone number (display name, recording, the member it is assigned to; null for nobody)
 */
export function useUpdatePhoneNumber() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data }: { id: string; data: { displayName?: string | null; isDefault?: boolean; enableRecording?: boolean; assignedUserId?: string | null } }) => {
      const client = await getClient();
      return client.put<Envelope<{ success: boolean }>>(`/telephony/phone-numbers/${id}`, data);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: phoneNumberKeys.all });
    },
  });
}

/**
 * Delete a phone number (includes billing removal)
 */
export function useDeletePhoneNumber() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const client = await getClient();
      return client.delete<Envelope<{ success: boolean }>>(`/telephony/phone-numbers/${id}`);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: phoneNumberKeys.all });
    },
  });
}

/**
 * Set a phone number as the default
 */
export function useSetDefaultPhoneNumber() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const client = await getClient();
      return client.post<Envelope<{ success: boolean }>>(`/telephony/phone-numbers/${id}/set-default`, {});
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: phoneNumberKeys.all });
    },
  });
}
