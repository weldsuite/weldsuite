import { z } from 'zod';

// ============================================================================
// Call Intelligence — VoIP phone number management and call-level sub-resources
// (transcription, stats). The voipCalls CRUD surface lives in
// /api/calls; this module adds the complementary phone-number management,
// call statistics, and call-transcription
// sub-resources.
//
// Backed by `voip_phone_numbers` + `crm_transcriptions` tables.
// Permission prefix: `activities:*`
// ============================================================================

export const updatePhoneNumberSchema = z.object({
  displayName: z.string().nullable().optional(),
  status: z.string().optional(),
  isDefault: z.boolean().optional(),
  formattedNumber: z.string().optional(),
  allowInbound: z.boolean().optional(),
  allowOutbound: z.boolean().optional(),
  enableRecording: z.boolean().optional(),
  description: z.string().optional(),
});

/** POST /api/calls: the call record a dialer creates before it dials. */
export const createCallSchema = z.object({
  direction: z.literal('outbound'),
  fromNumber: z.string().min(1),
  toNumber: z.string().min(1),
  fromNumberFormatted: z.string().optional(),
  toNumberFormatted: z.string().optional(),
  customerId: z.string().optional(),
  contactId: z.string().optional(),
  opportunityId: z.string().optional(),
  isRecorded: z.boolean().optional(),
  notes: z.string().optional(),
  /**
   * Click-to-call from a WeldDesk conversation: the call is linked to it, an
   * outbound call adds "Outbound call to <number>" to its timeline and the
   * call's end lands there too. Must be an existing conversation.
   */
  deskConversationId: z.string().min(1).optional(),
});

export const createCallTranscriptionSchema = z.object({
  language: z.string().optional(),
});

/** Most people ids one GET /api/calls/contact-stats request may ask for. */
export const CONTACT_CALL_STATS_MAX_IDS = 100;

/** GET /api/calls/contact-stats?contactIds=a,b,c — people ids, comma-separated. */
export const contactCallStatsQuerySchema = z.object({
  contactIds: z
    .string()
    .transform((v) => [...new Set(v.split(',').map((id) => id.trim()).filter(Boolean))])
    .pipe(z.array(z.string().max(30)).min(1).max(CONTACT_CALL_STATS_MAX_IDS)),
});

export const contactCallStatsSchema = z.object({
  contactId: z.string(),
  totalCalls: z.number().int(),
  inboundCalls: z.number().int(),
  outboundCalls: z.number().int(),
  /** Seconds. */
  totalDuration: z.number().int(),
  lastCallAt: z.string().nullable(),
});

export type ContactCallStats = z.infer<typeof contactCallStatsSchema>;
export type CreateCallInput = z.infer<typeof createCallSchema>;
export type UpdatePhoneNumberInput = z.infer<typeof updatePhoneNumberSchema>;
export type CreateCallTranscriptionInput = z.infer<typeof createCallTranscriptionSchema>;
