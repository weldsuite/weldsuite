/**
 * WeldDesk phone calls that run on LiveKit (carrier numbers): answering a
 * ringing call, which hands back the room to join, and declining it. Plain
 * functions on the app-api singleton, because the call context is not a hook
 * consumer of TanStack Query.
 */

import { isApiError } from '@weldsuite/api-client';
import { deskPhoneAnswerSchema } from '@weldsuite/app-api-client/schemas/call-responses';
import type { z } from 'zod';
import { appApi } from '@/lib/api/app-api-browser-client';

export type DeskPhoneAnswer = z.infer<typeof deskPhoneAnswerSchema>;

/** Why answering a ringing LiveKit call failed. */
export type DeskPhoneAnswerFailure = 'answered_elsewhere' | 'not_ringing' | 'answer_failed';

/** `POST /api/desk/phone/calls/:callId/answer`: claims the call and returns where its audio runs. */
export async function answerDeskPhoneCall(callId: string): Promise<DeskPhoneAnswer> {
  const res = await appApi.post<{ data: unknown }>(`/desk/phone/calls/${encodeURIComponent(callId)}/answer`, {});
  return deskPhoneAnswerSchema.parse(res.data);
}

/** `POST /api/desk/phone/calls/:callId/decline`: stops this member's ring; the others keep ringing. */
export async function declineDeskPhoneCall(callId: string): Promise<void> {
  await appApi.post(`/desk/phone/calls/${encodeURIComponent(callId)}/decline`, {});
}

/** Maps the answer route's refusals (409 `ALREADY_ANSWERED`, 403 `NOT_RINGING_FOR_YOU`, 404 gone) to a failure the UI words. */
export function deskPhoneAnswerFailure(error: unknown): DeskPhoneAnswerFailure {
  if (!isApiError(error)) return 'answer_failed';
  if (error.code === 'ALREADY_ANSWERED') return 'answered_elsewhere';
  if (error.code === 'NOT_RINGING_FOR_YOU' || error.status === 404) return 'not_ringing';
  return 'answer_failed';
}
