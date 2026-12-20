/**
 * WeldDesk phone settings: the workspace's numbers, the route of each number
 * and the AI voice agents a route can use. Routes are
 * `GET|PUT /api/desk/phone/routes` (call-api); the softphone and queue hooks
 * live in `use-desk-phone-queries.ts`.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { z } from 'zod';
import type { deskVoiceAgentSchema, UpsertDeskPhoneRoute } from '@weldsuite/core-api-client/schemas/desk-phone';
import {
  deskPhoneAudioAccessSchema,
  deskPhoneAudioSchema,
  type deskPhoneRouteSchema,
} from '@weldsuite/app-api-client/schemas/call-responses';
import type { DeskPhoneAudioSlot } from '@weldsuite/core-api-client/schemas/desk-phone';
import { useAppApiClient } from '@/lib/api/use-app-api';

export type DeskPhoneRoute = z.infer<typeof deskPhoneRouteSchema>;
export type DeskPhoneVoiceAgent = z.infer<typeof deskVoiceAgentSchema>;
/** A stored recorded clip (`POST /api/desk/phone/audio`). */
export type DeskPhoneAudio = z.infer<typeof deskPhoneAudioSchema>;

export interface DeskPhoneNumber {
  id: string;
  phoneNumber: string;
  displayName: string | null;
  status: string;
  /** `telnyx`, `didww` or `sip_trunk`; absent on servers that do not say. */
  provider?: string;
  /** The customer's own phone system the number lives on, when it is not one of ours. */
  sipTrunkId?: string | null;
}

export const deskPhoneSettingsKeys = {
  numbers: () => ['phone-numbers', 'list'] as const,
  agents: () => ['desk', 'phone', 'agents'] as const,
  routes: () => ['desk', 'phone', 'routes'] as const,
};

/** The workspace's phone numbers. */
export function useDeskPhoneNumbers() {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: deskPhoneSettingsKeys.numbers(),
    queryFn: async (): Promise<DeskPhoneNumber[]> => {
      const client = await getClient();
      const res = await client.get<{ data: DeskPhoneNumber[] }>('/call-intelligence/phone-numbers');
      return res.data ?? [];
    },
  });
}

/** Pull the numbers from the carrier. */
export function useSyncDeskPhoneNumbers() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const client = await getClient();
      return client.post<{ data: { count: number } }>('/telephony/phone-numbers/sync', {});
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: deskPhoneSettingsKeys.numbers() }),
  });
}

/** The AI voice agents (enabled or not), to pick one for a route or a keypad choice. */
export function useDeskPhoneVoiceAgents() {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: deskPhoneSettingsKeys.agents(),
    queryFn: async (): Promise<DeskPhoneVoiceAgent[]> => {
      const client = await getClient();
      const res = await client.get<{ data: DeskPhoneVoiceAgent[] }>('/desk/phone/agents');
      return res.data ?? [];
    },
  });
}

/** One route per phone number. */
export function useDeskPhoneRoutes() {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: deskPhoneSettingsKeys.routes(),
    queryFn: async (): Promise<DeskPhoneRoute[]> => {
      const client = await getClient();
      const res = await client.get<{ data: DeskPhoneRoute[] }>('/desk/phone/routes');
      return res.data ?? [];
    },
  });
}

/** Upsert the route of one number. A 400 / 404 rejects with an `ApiError` the editor maps onto its fields. */
export function useSaveDeskPhoneRoute() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: UpsertDeskPhoneRoute) => {
      const client = await getClient();
      const res = await client.put<{ data: DeskPhoneRoute }>('/desk/phone/routes', input);
      return res.data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: deskPhoneSettingsKeys.routes() }),
  });
}

/**
 * Upload a recorded clip for a number's route (`slot`: the greeting, the keypad
 * menu's prompt or the voicemail prompt). The body is the WAV the browser made
 * (16 kHz mono 16-bit); the answer is the key the route then stores
 * (`greetingAudioKey`, `menu.promptAudioKey`, `voicemailAudioKey`). A refused
 * clip rejects with an `ApiError` (`AUDIO_INVALID`, `AUDIO_TOO_LONG`).
 */
export function useUploadDeskPhoneAudio() {
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async (input: { numberId: string; slot: DeskPhoneAudioSlot; wav: Blob }): Promise<DeskPhoneAudio> => {
      const client = await getClient();
      const query = `numberId=${encodeURIComponent(input.numberId)}&slot=${input.slot}`;
      const res = await client.postBinary<{ data: unknown }>(`/desk/phone/audio?${query}`, input.wav, 'audio/wav');
      return deskPhoneAudioSchema.parse(res.data);
    },
  });
}

/** `POST /api/desk/phone/audio/access`: an hour-long link that plays a stored clip (the editor's play button). */
export function useMintDeskPhoneAudioLink() {
  const { getClient } = useAppApiClient();
  return async (key: string): Promise<string> => {
    const client = await getClient();
    const res = await client.post<{ data: unknown }>('/desk/phone/audio/access', { key });
    return deskPhoneAudioAccessSchema.parse(res.data).url;
  };
}
