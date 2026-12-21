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

/**
 * Where a call's audio runs, when the browser takes part in it: a LiveKit room
 * the browser joins with `token` (WeldCall on DIDWW numbers). Absent for a call
 * the browser's Telnyx client carries.
 */
export const callMediaSchema = z.object({
  engine: z.literal('livekit'),
  /** The LiveKit server's client URL. */
  url: z.string(),
  room: z.string(),
  /** A join token for that one room. */
  token: z.string(),
});

/**
 * `POST /api/calls`: the new call's id, its `media` when the call runs on
 * LiveKit, and whether it will be recorded (`isRecorded`: on LiveKit only when
 * the number records and the server has a recorder).
 */
export const callCreatedSchema = z.object({
  id: z.string(),
  isRecorded: z.boolean().optional(),
  media: callMediaSchema.optional(),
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
  sipTrunkId: nullableText,
  callerIdVerifiedAt: timestamp.nullable(),
  deletedAt: timestamp.nullable(),
  // DIDWW numbers: verification, emergency calling, billing (absent for other carriers).
  ...phoneNumberRegistrationFieldsSchema.shape,
});

/** `POST /api/call-intelligence/token`. */
export const callTokenSchema = z.object({
  token: z.string().nullable(),
  message: z.string().optional(),
  configured: z.boolean(),
  provider: z.literal('telnyx'),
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

/** `GET|PUT /api/desk/phone/softphone`: the member's softphone. */
export const deskSoftphoneSchema = z.object({
  /** Telnyx key and SIP connection are set. */
  configured: z.boolean(),
  /** The member's "take calls" switch. */
  available: z.boolean(),
  /** The member has their own telephony credential. */
  registered: z.boolean(),
  sipUsername: nullableText,
  /**
   * Which engine takes this member's calls: `livekit` (carrier numbers; the
   * browser joins a room and needs no SIP login) or `telnyx`. Absent on
   * servers that predate LiveKit inbound: treat as `telnyx`.
   */
  engine: z.enum(['livekit', 'telnyx']).optional(),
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

/** `POST /api/desk/phone/softphone/token`. */
export const deskSoftphoneTokenSchema = z.object({
  token: z.string().nullable(),
  configured: z.boolean(),
  sipUsername: nullableText,
});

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

/** One available Telnyx number, in the purchase UI's shape. */
export const availableNumberSchema = z
  .object({
    phone_number: z.string(),
    friendly_name: z.string(),
    iso_country: z.string(),
    locality: z.string().optional(),
    region: z.string().optional(),
    region_information: z.array(z.unknown()),
    cost_information: costSchema.optional(),
    features: z.array(z.object({ name: z.string() })),
    capabilities: z.object({ voice: z.boolean(), sms: z.boolean(), mms: z.boolean() }),
  })
  .passthrough();

export const telephonySearchSchema = z.object({ numbers: z.array(availableNumberSchema) });

/** `POST /api/telephony/phone-numbers/provision`: the Stripe Checkout to go through. */
export const telephonyCheckoutSchema = z.object({ requiresCheckout: z.literal(true), checkoutUrl: z.string() });

export const telephonySyncSchema = z.object({ count: z.number().int() });

export const telephonyAddressesSchema = z.object({ addresses: z.array(z.unknown()) });
export const telephonyAddressSchema = z.object({ address: z.unknown().optional() });
export const telephonyBundlesSchema = z.object({ bundles: z.array(z.unknown()) });

/** A regulatory requirement of ordering a number. */
export const orderingRequirementSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  fieldType: z.enum(['textual', 'address', 'document', 'action', 'datetime']),
  example: z.string().optional(),
  fieldValue: z.unknown().optional(),
  status: z.unknown().optional(),
});

export const telephonyRequirementsSchema = z.object({ requirements: z.array(orderingRequirementSchema) });

/** What a number's Telnyx order still owes. */
export const orderRequirementsSchema = z.object({
  orderId: z.unknown().optional(),
  phoneNumberOrderId: z.unknown().optional(),
  requirementsMet: z.boolean(),
  requirements: z.array(orderingRequirementSchema),
});

export const requirementsSubmittedSchema = z.object({ requirementsMet: z.boolean() });
export const telnyxDocumentSchema = z.object({ id: z.unknown(), filename: z.unknown() });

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

export const addressRequiredSchema = z.object({ required: z.boolean(), countryCode: z.string() });

/** A `voip_porting_orders` row. */
export const portingOrderSchema = z.object({
  id: z.string(),
  createdAt: timestamp,
  updatedAt: timestamp,
  createdByUserId: z.string(),
  phoneNumber: z.string(),
  formattedNumber: nullableText,
  countryCode: z.string(),
  numberType: z.string(),
  telnyxPortingOrderId: nullableText,
  status: z.string(),
  substatus: nullableText,
  requestedFocAt: timestamp.nullable(),
  actualFocAt: timestamp.nullable(),
  authorizedName: nullableText,
  businessName: nullableText,
  serviceAddress: z.record(z.string(), z.unknown()).nullable(),
  currentCarrier: nullableText,
  currentAccountNumber: nullableText,
  currentPin: nullableText,
  loaStorageKey: nullableText,
  billCopyStorageKey: nullableText,
  stripePriceId: nullableText,
  billingActivated: z.boolean(),
  billingError: nullableText,
  lastErrorCode: nullableText,
  lastErrorMessage: nullableText,
  voipPhoneNumberId: nullableText,
  deletedAt: timestamp.nullable(),
});

export const portingOrderRefSchema = z.object({ order: portingOrderSchema });
export const portingOrdersSchema = z.object({ orders: z.array(portingOrderSchema) });

export const portingPreflightSchema = z.object({
  portable: z.boolean(),
  reasons: z.array(z.string()),
  raw: z.unknown().optional(),
});

export const portingDocumentSchema = z.object({ storageKey: z.string() });

/** `POST /public/webhooks/telnyx/tools/lookup_crm`: what the voice agent reads. */
export const crmLookupResultSchema = z.object({
  matched: z.number().int(),
  results: z.array(
    z.object({
      type: z.enum(['contact', 'customer', 'lead']),
      id: z.string(),
      name: z.string(),
      email: z.string().nullable(),
      phone: z.string().nullable(),
      company: z.string().nullable(),
    }),
  ),
  message: z.string().optional(),
});

export const telnyxWebhookHealthSchema = z.object({ status: z.literal('ok'), service: z.literal('telnyx-webhook') });
