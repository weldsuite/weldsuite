import { z } from 'zod';
import { phoneNumberRegistrationFieldsSchema } from './phone-number-registration';

// ============================================================================
// WeldCall (call-api) response shapes, matching what the platform reads
// (`VoipCall`, `VoipPhoneNumber`, `CallStats` in
// apps/web/platform/lib/api/domains/call-intelligence.ts, and the phone
// number and porting hooks). The conformance suite validates both backends'
// answers against them. Zod 4.
// ============================================================================

const timestamp = z.string();
const nullableText = z.string().nullable();

/** `{ id }`: what the create and update routes answer. */
export const callIdRefSchema = z.object({ id: z.string() });

/** Where a call's audio runs: a LiveKit room the browser joins with `token`. */
export const callMediaSchema = z.object({
  engine: z.literal('livekit'),
  /** The LiveKit server's client URL. */
  url: z.string(),
  room: z.string(),
  /** A join token for that one room. */
  token: z.string(),
});

/**
 * `POST /api/calls`: the new call's id, the room it runs in
 * (`media`), and whether it will be recorded (`isRecorded`: only when the
 * number records and the server has a recorder).
 */
export const callCreatedSchema = z.object({
  id: z.string(),
  isRecorded: z.boolean().optional(),
  media: callMediaSchema,
});

/** `{ success: true }`. */
export const callSuccessSchema = z.object({ success: z.literal(true) });

/** A `voip_calls` row. */
export const voipCallSchema = z.object({
  id: z.string(),
  createdAt: timestamp,
  updatedAt: timestamp,
  userId: z.string(),
  provider: z.string(),
  providerCallId: nullableText,
  providerSessionId: nullableText,
  providerLegId: nullableText,
  direction: z.string(),
  status: z.string(),
  fromNumber: z.string(),
  toNumber: z.string(),
  fromNumberFormatted: nullableText,
  toNumberFormatted: nullableText,
  initiatedAt: timestamp,
  answeredAt: timestamp.nullable(),
  endedAt: timestamp.nullable(),
  duration: z.number().int().nullable(),
  isRecorded: z.boolean().nullable(),
  recordingStorageKey: nullableText,
  recordingStorageUrl: nullableText,
  recordingFileSize: z.number().int().nullable(),
  recordingDuration: z.number().int().nullable(),
  recordingSid: nullableText,
  transcriptionId: nullableText,
  transcriptionStatus: nullableText,
  customerId: nullableText,
  contactId: nullableText,
  opportunityId: nullableText,
  activityId: nullableText,
  deskConversationId: nullableText,
  queueEnteredAt: timestamp.nullable(),
  agentAnsweredAt: timestamp.nullable(),
  answeredByUserId: nullableText,
  outcome: z.enum(['answered', 'abandoned', 'missed', 'voicemail']).nullable(),
  departmentId: nullableText,
  creditsConsumed: z.number().int().nullable(),
  creditTransactionId: nullableText,
  aiSummary: nullableText,
  aiSentiment: nullableText,
  aiKeyTopics: z.array(z.string()).nullable(),
  aiActionItems: z.array(z.string()).nullable(),
  aiAnalyzedAt: timestamp.nullable(),
  hangupCause: nullableText,
  hangupSource: nullableText,
  errorMessage: nullableText,
  callQualityScore: nullableText,
  notes: nullableText,
});

/** `PUT /api/calls/:id`: the id with the fields that were sent. */
export const voipCallUpdatedSchema = z
  .object({ id: z.string() })
  .catchall(z.unknown());

/** A `voip_phone_numbers` row. */
export const voipPhoneNumberSchema = z.object({
  id: z.string(),
  createdAt: timestamp,
  updatedAt: timestamp,
  provider: z.string(),
  phoneNumber: z.string(),
  formattedNumber: nullableText,
  countryCode: z.string(),
  numberType: nullableText,
  providerPhoneNumberId: nullableText,
  providerConnectionId: nullableText,
  status: z.string(),
  assignedUserId: nullableText,
  assignedAt: timestamp.nullable(),
  isDefault: z.boolean().nullable(),
  allowInbound: z.boolean().nullable(),
  allowOutbound: z.boolean().nullable(),
  enableRecording: z.boolean().nullable(),
  displayName: nullableText,
  description: nullableText,
  callerIdVerifiedAt: timestamp.nullable(),
  deletedAt: timestamp.nullable(),
  // DIDWW numbers: verification, emergency calling, billing (absent for other carriers).
  ...phoneNumberRegistrationFieldsSchema.shape,
});

/** `GET /api/call-intelligence/stats`. */
export const callStatsSchema = z.object({
  totalCalls: z.number().int(),
  completedCalls: z.number().int(),
  totalDuration: z.number().int(),
  avgDuration: z.number().int(),
  inboundCalls: z.number().int(),
  outboundCalls: z.number().int(),
  recordedCalls: z.number().int(),
  totalCreditsConsumed: z.number().int(),
});

const transcriptSegmentSchema = z
  .object({
    id: z.string(),
    transcriptionId: z.string(),
    speakerId: z.number().int(),
    speakerLabel: nullableText,
    text: z.string(),
    startTime: z.number(),
    endTime: z.number(),
    sequenceNumber: z.number().int(),
    start: z.number(),
    end: z.number(),
    speaker: nullableText,
  })
  .passthrough();

/** A call's transcription with its segments. */
export const callTranscriptionSchema = z
  .object({
    id: z.string(),
    activityId: z.string(),
    status: z.string(),
    fullText: nullableText,
    language: nullableText,
    segments: z.array(transcriptSegmentSchema),
  })
  .passthrough();

/** A call transcription's progress. */
export const callTranscriptionStatusSchema = z.union([
  z.object({ exists: z.literal(false) }),
  z.object({
    exists: z.literal(true),
    id: z.string(),
    status: z.string(),
    errorMessage: nullableText,
    processingStartedAt: timestamp.nullable(),
    processingCompletedAt: timestamp.nullable(),
    wordCount: z.number().int().nullable(),
    speakerCount: z.number().int().nullable(),
  }),
]);

const menuDigit = z.enum(['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '*', '#']);

/** One keypad choice of a menu route. */
export const deskPhoneMenuChoiceResponseSchema = z.object({
  digit: menuDigit,
  label: z.string().optional(),
  action: z.enum(['ai_agent', 'agents', 'forward', 'voicemail']),
  voiceAgentId: z.string().optional(),
  departmentId: z.string().nullable().optional(),
  forwardToE164: z.string().optional(),
});

/** `desk_phone_routes.options`: only the keys that were set are present. */
export const deskPhoneRouteOptionsResponseSchema = z.object({
  greeting: z.string().optional(),
  language: z.string().optional(),
  departmentId: z.string().nullable().optional(),
  ringSeconds: z.number().int().optional(),
  maxWaitSeconds: z.number().int().optional(),
  whenUnanswered: z.enum(['voicemail', 'hangup']).optional(),
  voicemailGreeting: z.string().optional(),
  /** Recorded clips (numbers on LiveKit): storage keys from `POST /api/desk/phone/audio`. */
  greetingAudioKey: z.string().optional(),
  voicemailAudioKey: z.string().optional(),
  menu: z
    .object({
      prompt: z.string().optional(),
      promptAudioKey: z.string().optional(),
      choices: z.array(deskPhoneMenuChoiceResponseSchema),
      fallbackDigit: menuDigit.nullable().optional(),
    })
    .optional(),
});

/** A WeldDesk phone route (`toRouteJson`). */
export const deskPhoneRouteSchema = z.object({
  id: z.string(),
  createdAt: timestamp,
  updatedAt: timestamp,
  voipPhoneNumberId: z.string(),
  action: z.enum(['ai_agent', 'forward', 'hangup', 'agents', 'voicemail', 'menu']),
  voiceAgentId: nullableText,
  forwardToE164: nullableText,
  schedule: z.record(z.string(), z.unknown()).nullable(),
  options: deskPhoneRouteOptionsResponseSchema.nullable(),
});

/** `GET|PUT /api/desk/phone/softphone`: whether this member's browser rings for calls. */
export const deskSoftphoneSchema = z.object({
  /** This server takes inbound calls. */
  configured: z.boolean(),
  /** The member's "take calls" switch. */
  available: z.boolean(),
  /** Which engine takes the calls. */
  engine: z.literal('livekit'),
});

/** `POST /api/desk/phone/calls/:callId/answer`: where the answered call's audio runs. */
export const deskPhoneAnswerSchema = z.object({
  id: z.string(),
  media: z.object({
    engine: z.literal('livekit'),
    url: z.string(),
    room: z.string(),
    token: z.string(),
  }),
});

/** `POST /api/desk/phone/audio?numberId=&slot=`: a stored clip. */
export const deskPhoneAudioSchema = z.object({ key: z.string(), durationMs: z.number().int().nonnegative() });

/** `POST /api/desk/phone/audio/access`: an hour-long link to play a clip. */
export const deskPhoneAudioAccessSchema = z.object({ url: z.string() });

/** One caller of `GET /api/desk/phone/queue`. */
export const deskPhoneQueueItemSchema = z.object({
  callId: z.string(),
  conversationId: nullableText,
  fromNumber: z.string(),
  callerName: nullableText,
  departmentId: nullableText,
  waitingSince: timestamp,
  ringing: z.boolean(),
});

/** `POST /api/desk/phone/queue/:callId/pickup`. */
export const deskPhonePickupSchema = z.object({ callId: z.string(), ringing: z.literal(true) });

/** `{ ok: true }`. */
export const okSchema = z.object({ ok: z.literal(true) });

/** `GET /api/telephony/configured`. */
export const telephonyConfiguredSchema = z.object({ configured: z.boolean() });

const costSchema = z.object({ currency: z.unknown(), monthly_cost: z.string(), upfront_cost: z.string() });

export const telephonyPricingSchema = z.object({
  pricing: z.array(
    z.object({
      countryCode: z.string(),
      numberType: z.string(),
      monthlyPrice: z.number(),
      setupFee: z.number(),
      currency: z.string(),
      stripePriceId: z.string().optional(),
    }),
  ),
});

export const telephonyServiceRatesSchema = z.object({
  rates: z.object({ voipCallMinute: z.number(), callTranscriptionMinute: z.number() }),
});

