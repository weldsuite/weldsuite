import { z } from 'zod';

// ============================================================================
// WeldBound (bound module): marketing email. Request and response shapes of
// `/api/bound/*` (session API) and the public JSON the portal reads from
// `/public/bound/*`. Zod 4. Every exported name is `Bound`-prefixed so the
// barrel export stays collision-free.
// ============================================================================

const timestamp = z.string();
const nullableTimestamp = z.string().nullable();
const nullableString = z.string().nullable();

// ── constants ───────────────────────────────────────────────────────────────

export const BOUND_SUBSCRIPTION_STATUSES = ['pending', 'subscribed', 'unsubscribed', 'cleaned', 'complained'] as const;
export const BOUND_SUBSCRIPTION_SOURCES = [
  'form',
  'api',
  'import',
  'checkout',
  'manual',
  'preference_centre',
  'connect',
] as const;
export const BOUND_CONSENT_ACTIONS = [
  'requested',
  'confirmed',
  'subscribed',
  'unsubscribed',
  'cleaned',
  'complained',
  'erased',
] as const;
export const BOUND_ACTOR_TYPES = ['contact', 'member', 'system'] as const;
export const BOUND_CAMPAIGN_STATUSES = [
  'draft',
  'scheduled',
  'sending',
  'paused',
  'sent',
  'cancelled',
  'failed',
] as const;
export const BOUND_SEND_STATUSES = [
  'queued',
  'submitting',
  'submitted',
  'delivered',
  'deferred',
  'bounced',
  'failed',
  'skipped',
  'unknown',
] as const;
export const BOUND_IMPORT_STATUSES = ['open', 'completed', 'failed'] as const;
export const BOUND_SUPPRESSION_REASONS = ['erased', 'manual'] as const;
export const BOUND_SENDING_TIERS = ['new', 'standard', 'trusted', 'restricted', 'suspended'] as const;
export const BOUND_CHECK_KEYS = [
  'topic',
  'audience',
  'subject',
  'sender',
  'domain',
  'dmarc',
  'address',
  'content',
  'mergeTags',
  'size',
  'pool',
  'linkDomain',
  'policy',
  'quota',
] as const;
export const BOUND_BLOCK_TYPES = [
  'logo',
  'heading',
  'text',
  'image',
  'button',
  'divider',
  'spacer',
  'columns',
  'social',
  'html',
  'footer',
] as const;
/** Block types that may sit inside a `columns` block. */
export const BOUND_NESTED_BLOCK_TYPES = ['heading', 'text', 'image', 'button', 'spacer'] as const;
export const BOUND_SOCIAL_NETWORKS = [
  'facebook',
  'instagram',
  'linkedin',
  'x',
  'youtube',
  'tiktok',
  'website',
] as const;
export const BOUND_ALIGNMENTS = ['left', 'center', 'right'] as const;
export const BOUND_MAX_BLOCKS = 200;
export const BOUND_MAX_IMPORT_ROWS_PER_CALL = 1000;
export const BOUND_MAX_TEST_EMAILS = 5;
export const BOUND_MAX_ASSET_BYTES = 5 * 1024 * 1024;

export const boundSubscriptionStatusSchema = z.enum(BOUND_SUBSCRIPTION_STATUSES);
export const boundSubscriptionSourceSchema = z.enum(BOUND_SUBSCRIPTION_SOURCES);
export const boundConsentActionSchema = z.enum(BOUND_CONSENT_ACTIONS);
export const boundActorTypeSchema = z.enum(BOUND_ACTOR_TYPES);
export const boundCampaignStatusSchema = z.enum(BOUND_CAMPAIGN_STATUSES);
export const boundSendStatusSchema = z.enum(BOUND_SEND_STATUSES);
export const boundImportStatusSchema = z.enum(BOUND_IMPORT_STATUSES);
export const boundSuppressionReasonSchema = z.enum(BOUND_SUPPRESSION_REASONS);
export const boundSendingTierSchema = z.enum(BOUND_SENDING_TIERS);
export const boundCheckKeySchema = z.enum(BOUND_CHECK_KEYS);
export const boundAlignmentSchema = z.enum(BOUND_ALIGNMENTS);
export const boundSocialNetworkSchema = z.enum(BOUND_SOCIAL_NETWORKS);

export type BoundSubscriptionStatus = z.infer<typeof boundSubscriptionStatusSchema>;
export type BoundSubscriptionSource = z.infer<typeof boundSubscriptionSourceSchema>;
export type BoundConsentAction = z.infer<typeof boundConsentActionSchema>;
export type BoundActorType = z.infer<typeof boundActorTypeSchema>;
export type BoundCampaignStatus = z.infer<typeof boundCampaignStatusSchema>;
export type BoundSendStatus = z.infer<typeof boundSendStatusSchema>;
export type BoundImportStatus = z.infer<typeof boundImportStatusSchema>;
export type BoundSuppressionReason = z.infer<typeof boundSuppressionReasonSchema>;
export type BoundSendingTier = z.infer<typeof boundSendingTierSchema>;
export type BoundCheckKey = z.infer<typeof boundCheckKeySchema>;
export type BoundAlignment = z.infer<typeof boundAlignmentSchema>;
export type BoundSocialNetwork = z.infer<typeof boundSocialNetworkSchema>;

// ── block document ──────────────────────────────────────────────────────────

const blockId = z.string().min(1).max(64);

export const boundDocumentSettingsSchema = z.object({
  backgroundColor: z.string(),
  contentBackground: z.string(),
  contentWidth: z.number().int().min(320).max(800),
  fontFamily: z.string(),
  textColor: z.string(),
  linkColor: z.string(),
});

const logoBlock = z.object({
  id: blockId,
  type: z.literal('logo'),
  props: z.object({
    src: z.string(),
    alt: z.string(),
    width: z.number().int().min(1).max(600).default(120),
    align: boundAlignmentSchema,
    href: z.string().nullish(),
  }),
});

const headingBlock = z.object({
  id: blockId,
  type: z.literal('heading'),
  props: z.object({
    text: z.string(),
    level: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    align: boundAlignmentSchema,
    color: z.string().nullish(),
  }),
});

const textBlock = z.object({
  id: blockId,
  type: z.literal('text'),
  props: z.object({ html: z.string(), align: boundAlignmentSchema }),
});

const imageBlock = z.object({
  id: blockId,
  type: z.literal('image'),
  props: z.object({
    src: z.string(),
    alt: z.string(),
    /** Pixels; null = full width. */
    width: z.number().int().min(1).max(800).nullish(),
    align: boundAlignmentSchema,
    href: z.string().nullish(),
  }),
});

const buttonBlock = z.object({
  id: blockId,
  type: z.literal('button'),
  props: z.object({
    label: z.string(),
    href: z.string(),
    align: boundAlignmentSchema,
    backgroundColor: z.string(),
    textColor: z.string(),
    radius: z.number().int().min(0).max(50),
  }),
});

const dividerBlock = z.object({
  id: blockId,
  type: z.literal('divider'),
  props: z.object({ color: z.string(), thickness: z.number().int().min(1).max(10) }),
});

const spacerBlock = z.object({
  id: blockId,
  type: z.literal('spacer'),
  props: z.object({ height: z.number().int().min(1).max(200) }),
});

const socialBlock = z.object({
  id: blockId,
  type: z.literal('social'),
  props: z.object({
    links: z.array(z.object({ network: boundSocialNetworkSchema, url: z.string() })).max(10),
    align: boundAlignmentSchema,
  }),
});

const htmlBlock = z.object({
  id: blockId,
  type: z.literal('html'),
  props: z.object({ html: z.string() }),
});

const footerBlock = z.object({
  id: blockId,
  type: z.literal('footer'),
  props: z.object({ text: z.string().nullish(), align: boundAlignmentSchema }),
});

/** Blocks allowed inside a column. */
export const boundNestedBlockSchema = z.discriminatedUnion('type', [
  headingBlock,
  textBlock,
  imageBlock,
  buttonBlock,
  spacerBlock,
]);

const columnsBlock = z.object({
  id: blockId,
  type: z.literal('columns'),
  props: z.object({
    /** Two or three columns. */
    columns: z.array(z.object({ blocks: z.array(boundNestedBlockSchema).max(BOUND_MAX_BLOCKS) })).min(2).max(3),
  }),
});

export const boundBlockSchema = z.discriminatedUnion('type', [
  logoBlock,
  headingBlock,
  textBlock,
  imageBlock,
  buttonBlock,
  dividerBlock,
  spacerBlock,
  columnsBlock,
  socialBlock,
  htmlBlock,
  footerBlock,
]);

export const boundDocumentSchema = z.object({
  version: z.literal(1),
  settings: boundDocumentSettingsSchema,
  blocks: z.array(boundBlockSchema).max(BOUND_MAX_BLOCKS),
});

export type BoundDocumentSettings = z.infer<typeof boundDocumentSettingsSchema>;
export type BoundNestedBlock = z.infer<typeof boundNestedBlockSchema>;
export type BoundBlock = z.infer<typeof boundBlockSchema>;
export type BoundBlockType = BoundBlock['type'];
export type BoundDocument = z.infer<typeof boundDocumentSchema>;

// ── settings, topics ────────────────────────────────────────────────────────

export const boundSettingsSchema = z.object({
  id: z.string(),
  fromName: nullableString,
  fromEmail: nullableString,
  replyTo: nullableString,
  postalAddress: nullableString,
  footerText: nullableString,
  doubleOptIn: z.boolean(),
  trackOpens: z.boolean(),
  trackClicks: z.boolean(),
  brandLogoUrl: nullableString,
  brandColor: nullableString,
  locale: nullableString,
  createdAt: timestamp,
  updatedAt: timestamp,
});

export const updateBoundSettingsSchema = z.object({
  fromName: nullableString.optional(),
  fromEmail: nullableString.optional(),
  replyTo: nullableString.optional(),
  postalAddress: nullableString.optional(),
  footerText: nullableString.optional(),
  doubleOptIn: z.boolean().optional(),
  trackOpens: z.boolean().optional(),
  trackClicks: z.boolean().optional(),
  brandLogoUrl: nullableString.optional(),
  brandColor: nullableString.optional(),
  locale: nullableString.optional(),
});

export const boundTopicSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: nullableString,
  isDefault: z.boolean(),
  visible: z.boolean(),
  position: z.number(),
  archivedAt: nullableTimestamp,
  subscriberCount: z.number().optional(),
  createdAt: timestamp,
  updatedAt: timestamp,
});

export const createBoundTopicSchema = z.object({
  name: z.string().min(1).max(255),
  description: z.string().max(2000).nullish(),
  visible: z.boolean().optional(),
  position: z.number().int().optional(),
});

export const updateBoundTopicSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  description: z.string().max(2000).nullish(),
  visible: z.boolean().optional(),
  position: z.number().int().optional(),
});

export type BoundSettings = z.infer<typeof boundSettingsSchema>;
export type UpdateBoundSettingsInput = z.infer<typeof updateBoundSettingsSchema>;
export type BoundTopic = z.infer<typeof boundTopicSchema>;
export type CreateBoundTopicInput = z.infer<typeof createBoundTopicSchema>;
export type UpdateBoundTopicInput = z.infer<typeof updateBoundTopicSchema>;

// ── contacts, subscriptions, consent ────────────────────────────────────────

export const boundSubscriptionSchema = z.object({
  id: z.string(),
  personId: z.string(),
  topicId: z.string(),
  email: z.string(),
  status: boundSubscriptionStatusSchema,
  source: boundSubscriptionSourceSchema,
  sourceId: nullableString,
  requestedAt: timestamp,
  confirmedAt: nullableTimestamp,
  unsubscribedAt: nullableTimestamp,
  unsubscribeReason: nullableString,
  lastSentAt: nullableTimestamp.optional(),
  lastOpenedAt: nullableTimestamp,
  lastClickedAt: nullableTimestamp,
});

export const boundConsentEventSchema = z.object({
  id: z.string(),
  topicId: nullableString,
  action: boundConsentActionSchema,
  source: boundSubscriptionSourceSchema,
  actorType: boundActorTypeSchema,
  actorId: nullableString,
  ip: nullableString,
  createdAt: timestamp,
  detail: z.record(z.string(), z.unknown()).nullable(),
});

export const boundContactSchema = z.object({
  personId: z.string(),
  name: z.string(),
  firstName: nullableString,
  lastName: nullableString,
  email: z.string(),
  inCrm: z.boolean(),
  subscriptions: z.array(boundSubscriptionSchema),
  lastOpenedAt: nullableTimestamp,
  lastClickedAt: nullableTimestamp,
});

export const boundSendSchema = z.object({
  id: z.string(),
  campaignId: z.string(),
  personId: z.string(),
  subscriptionId: z.string(),
  email: z.string(),
  status: boundSendStatusSchema,
  skipReason: nullableString,
  mtaMessageId: nullableString,
  submittedAt: nullableTimestamp,
  deliveredAt: nullableTimestamp,
  bouncedAt: nullableTimestamp,
  bounceKind: z.enum(['hard', 'soft']).nullable(),
  error: nullableString,
  firstOpenedAt: nullableTimestamp,
  openCount: z.number(),
  firstClickedAt: nullableTimestamp,
  clickCount: z.number(),
  unsubscribedAt: nullableTimestamp,
  complainedAt: nullableTimestamp,
  createdAt: timestamp,
  updatedAt: timestamp,
});

export const boundContactSendSchema = boundSendSchema.extend({ campaignName: z.string() });

export const boundContactDetailSchema = boundContactSchema.extend({
  consentEvents: z.array(boundConsentEventSchema),
  recentSends: z.array(boundContactSendSchema),
});

export const listBoundContactsQuerySchema = z.object({
  search: z.string().optional(),
  topicId: z.string().optional(),
  status: boundSubscriptionStatusSchema.optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export const createBoundContactSchema = z.object({
  email: z.string().email().max(320),
  firstName: z.string().max(255).optional(),
  lastName: z.string().max(255).optional(),
  topicIds: z.array(z.string()).min(1),
  /** How consent was given. Required. */
  note: z.string().min(1).max(2000),
  doubleOptIn: z.boolean().optional(),
});

export const addBoundSubscriptionSchema = z.object({
  topicId: z.string().min(1),
  note: z.string().min(1).max(2000),
  doubleOptIn: z.boolean().optional(),
});

export type BoundSubscription = z.infer<typeof boundSubscriptionSchema>;
export type BoundConsentEvent = z.infer<typeof boundConsentEventSchema>;
export type BoundContact = z.infer<typeof boundContactSchema>;
export type BoundContactDetail = z.infer<typeof boundContactDetailSchema>;
export type BoundSend = z.infer<typeof boundSendSchema>;
export type BoundContactSend = z.infer<typeof boundContactSendSchema>;
export type ListBoundContactsQuery = z.infer<typeof listBoundContactsQuerySchema>;
export type CreateBoundContactInput = z.infer<typeof createBoundContactSchema>;
export type AddBoundSubscriptionInput = z.infer<typeof addBoundSubscriptionSchema>;

// ── imports, suppressions ───────────────────────────────────────────────────

export const boundImportErrorSchema = z.object({ row: z.number(), message: z.string() });

export const boundImportSchema = z.object({
  id: z.string(),
  fileName: z.string(),
  status: boundImportStatusSchema,
  topicIds: z.array(z.string()),
  listId: nullableString,
  attestation: z.string(),
  consentCollectedAt: nullableTimestamp,
  totalRows: z.number(),
  createdCount: z.number(),
  updatedCount: z.number(),
  skippedCount: z.number(),
  errorCount: z.number(),
  errors: z.array(boundImportErrorSchema).nullable(),
  createdBy: z.string(),
  createdAt: timestamp,
  completedAt: nullableTimestamp,
});

export const createBoundImportSchema = z.object({
  fileName: z.string().min(1).max(255),
  topicIds: z.array(z.string()).min(1),
  listId: z.string().nullish(),
  attestation: z.string().min(1),
  consentCollectedAt: z.string().nullish(),
});

export const boundImportRowSchema = z.object({
  email: z.string(),
  firstName: z.string().optional(),
  lastName: z.string().optional(),
  tags: z.array(z.string()).optional(),
});

export const addBoundImportRowsSchema = z.object({
  rows: z.array(boundImportRowSchema).min(1).max(BOUND_MAX_IMPORT_ROWS_PER_CALL),
});

export const boundImportRowsResultSchema = z.object({
  created: z.number(),
  updated: z.number(),
  skipped: z.number(),
  errors: z.array(boundImportErrorSchema),
});

export const boundSuppressionSchema = z.object({
  id: z.string(),
  /** Masked hint (j***@example.com); the address itself is stored hashed. */
  emailHint: z.string().optional(),
  reason: boundSuppressionReasonSchema,
  note: nullableString,
  createdBy: nullableString,
  createdAt: timestamp,
});

export const createBoundSuppressionSchema = z.object({
  email: z.string().email().max(320),
  note: z.string().max(2000).optional(),
});

export type BoundImportError = z.infer<typeof boundImportErrorSchema>;
export type BoundImport = z.infer<typeof boundImportSchema>;
export type CreateBoundImportInput = z.infer<typeof createBoundImportSchema>;
export type BoundImportRow = z.infer<typeof boundImportRowSchema>;
export type AddBoundImportRowsInput = z.infer<typeof addBoundImportRowsSchema>;
export type BoundImportRowsResult = z.infer<typeof boundImportRowsResultSchema>;
export type BoundSuppression = z.infer<typeof boundSuppressionSchema>;
export type CreateBoundSuppressionInput = z.infer<typeof createBoundSuppressionSchema>;

// ── templates, render, assets ───────────────────────────────────────────────

export const boundTemplateSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: nullableString,
  document: boundDocumentSchema,
  createdAt: timestamp,
  updatedAt: timestamp,
});

/** A starter template shipped with the app (not stored in the workspace). */
export const boundStarterTemplateSchema = z.object({
  key: z.string(),
  name: z.string(),
  description: nullableString,
  document: boundDocumentSchema,
});

export const createBoundTemplateSchema = z.object({
  name: z.string().min(1).max(255),
  description: z.string().max(2000).nullish(),
  document: boundDocumentSchema,
});

export const updateBoundTemplateSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  description: z.string().max(2000).nullish(),
  document: boundDocumentSchema.optional(),
});

export const listBoundTemplatesQuerySchema = z.object({
  search: z.string().optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export const renderBoundDocumentSchema = z.object({
  document: boundDocumentSchema,
  subject: z.string().optional(),
  preheader: z.string().optional(),
  personId: z.string().optional(),
});

export const boundRenderResultSchema = z.object({
  html: z.string(),
  text: z.string(),
  warnings: z.array(z.string()),
});

export const boundAssetSchema = z.object({ id: z.string(), url: z.string() });

export type BoundTemplate = z.infer<typeof boundTemplateSchema>;
export type BoundStarterTemplate = z.infer<typeof boundStarterTemplateSchema>;
export type CreateBoundTemplateInput = z.infer<typeof createBoundTemplateSchema>;
export type UpdateBoundTemplateInput = z.infer<typeof updateBoundTemplateSchema>;
export type ListBoundTemplatesQuery = z.infer<typeof listBoundTemplatesQuerySchema>;
export type RenderBoundDocumentInput = z.infer<typeof renderBoundDocumentSchema>;
export type BoundRenderResult = z.infer<typeof boundRenderResultSchema>;
export type BoundAsset = z.infer<typeof boundAssetSchema>;

// ── campaigns ───────────────────────────────────────────────────────────────

export const boundAudienceSchema = z.object({
  listIds: z.array(z.string()),
  excludeListIds: z.array(z.string()),
});

export const boundUtmSchema = z.object({
  source: z.string().optional(),
  medium: z.string().optional(),
  campaign: z.string().optional(),
  term: z.string().optional(),
  content: z.string().optional(),
});

export const boundCampaignSchema = z.object({
  id: z.string(),
  name: z.string(),
  status: boundCampaignStatusSchema,
  topicId: nullableString,
  audience: boundAudienceSchema,
  subject: z.string(),
  preheader: nullableString,
  fromName: nullableString,
  fromEmail: nullableString,
  replyTo: nullableString,
  templateId: nullableString,
  document: boundDocumentSchema.nullable(),
  /** Rendered snapshot taken at schedule time; omitted in lists. */
  html: nullableString.optional(),
  textContent: nullableString.optional(),
  trackOpens: z.boolean(),
  trackClicks: z.boolean(),
  utm: boundUtmSchema.nullable(),
  scheduledAt: nullableTimestamp,
  startedAt: nullableTimestamp,
  finishedAt: nullableTimestamp,
  pausedAt: nullableTimestamp,
  pauseReason: nullableString,
  resumeCount: z.number(),
  recipientsTotal: z.number(),
  submittedCount: z.number(),
  deliveredCount: z.number(),
  bouncedCount: z.number(),
  softBouncedCount: z.number(),
  failedCount: z.number(),
  skippedCount: z.number(),
  openedCount: z.number(),
  openTotal: z.number(),
  clickedCount: z.number(),
  clickTotal: z.number(),
  machineClickTotal: z.number(),
  unsubscribedCount: z.number(),
  complainedCount: z.number(),
  createdBy: nullableString,
  updatedBy: nullableString,
  createdAt: timestamp,
  updatedAt: timestamp,
});

export const listBoundCampaignsQuerySchema = z.object({
  status: boundCampaignStatusSchema.optional(),
  search: z.string().optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export const createBoundCampaignSchema = z.object({
  name: z.string().min(1).max(255),
  topicId: z.string().nullish(),
  audience: boundAudienceSchema.optional(),
  subject: z.string().max(998).optional(),
  preheader: z.string().max(500).nullish(),
  fromName: z.string().max(255).nullish(),
  fromEmail: z.string().max(255).nullish(),
  replyTo: z.string().max(255).nullish(),
  templateId: z.string().nullish(),
  document: boundDocumentSchema.nullish(),
  trackOpens: z.boolean().optional(),
  trackClicks: z.boolean().optional(),
  utm: boundUtmSchema.nullish(),
});

/** PATCH: only in `draft` or `paused` (paused: subject and content stay fixed). */
export const updateBoundCampaignSchema = createBoundCampaignSchema.partial();

export const boundAudienceCountInputSchema = z.object({
  topicId: z.string(),
  listIds: z.array(z.string()),
  excludeListIds: z.array(z.string()),
});

export const boundAudienceCountSchema = z.object({ count: z.number() });

export const boundCheckSchema = z.object({
  key: boundCheckKeySchema,
  ok: z.boolean(),
  message: z.string(),
});

export const boundChecksSchema = z.object({ ok: z.boolean(), checks: z.array(boundCheckSchema) });

export const sendBoundTestSchema = z.object({
  emails: z.array(z.string().email()).min(1).max(BOUND_MAX_TEST_EMAILS),
});

/** `scheduledAt` null or absent = send now. */
export const scheduleBoundCampaignSchema = z.object({ scheduledAt: z.string().nullish() });

export const boundReportCountersSchema = z.object({
  recipientsTotal: z.number(),
  submittedCount: z.number(),
  deliveredCount: z.number(),
  bouncedCount: z.number(),
  softBouncedCount: z.number(),
  failedCount: z.number(),
  skippedCount: z.number(),
  openedCount: z.number(),
  openTotal: z.number(),
  clickedCount: z.number(),
  clickTotal: z.number(),
  machineClickTotal: z.number(),
  unsubscribedCount: z.number(),
  complainedCount: z.number(),
});

export const boundReportSchema = z.object({
  counters: boundReportCountersSchema,
  rates: z.object({
    delivery: z.number(),
    open: z.number(),
    click: z.number(),
    unsubscribe: z.number(),
    complaint: z.number(),
    bounce: z.number(),
  }),
  links: z.array(z.object({ idx: z.number(), url: z.string(), clickTotal: z.number(), clickUnique: z.number() })),
  domains: z.array(
    z.object({
      domain: z.string(),
      delivered: z.number(),
      bounced: z.number(),
      opened: z.number(),
      clicked: z.number(),
    }),
  ),
  timeline: z.array(z.object({ hour: z.string(), opens: z.number(), clicks: z.number() })),
});

export const listBoundRecipientsQuerySchema = z.object({
  status: boundSendStatusSchema.optional(),
  search: z.string().optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export type BoundAudience = z.infer<typeof boundAudienceSchema>;
export type BoundUtm = z.infer<typeof boundUtmSchema>;
export type BoundCampaign = z.infer<typeof boundCampaignSchema>;
export type ListBoundCampaignsQuery = z.infer<typeof listBoundCampaignsQuerySchema>;
export type CreateBoundCampaignInput = z.infer<typeof createBoundCampaignSchema>;
export type UpdateBoundCampaignInput = z.infer<typeof updateBoundCampaignSchema>;
export type BoundAudienceCountInput = z.infer<typeof boundAudienceCountInputSchema>;
export type BoundAudienceCount = z.infer<typeof boundAudienceCountSchema>;
export type BoundCheck = z.infer<typeof boundCheckSchema>;
export type BoundChecks = z.infer<typeof boundChecksSchema>;
export type SendBoundTestInput = z.infer<typeof sendBoundTestSchema>;
export type ScheduleBoundCampaignInput = z.infer<typeof scheduleBoundCampaignSchema>;
export type BoundReportCounters = z.infer<typeof boundReportCountersSchema>;
export type BoundReport = z.infer<typeof boundReportSchema>;
export type ListBoundRecipientsQuery = z.infer<typeof listBoundRecipientsQuerySchema>;

// ── overview ────────────────────────────────────────────────────────────────

export const boundOverviewSchema = z.object({
  subscribedByTopic: z.array(z.object({ topicId: z.string(), name: z.string(), count: z.number() })),
  campaigns: z.object({
    draft: z.number(),
    scheduled: z.number(),
    sending: z.number(),
    sent: z.number(),
  }),
  last30Days: z.object({
    sent: z.number(),
    delivered: z.number(),
    opened: z.number(),
    clicked: z.number(),
    unsubscribed: z.number(),
    complained: z.number(),
  }),
  recentCampaigns: z.array(boundCampaignSchema),
});

export type BoundOverview = z.infer<typeof boundOverviewSchema>;

// ── domains, sending status, publishable keys ───────────────────────────────

export const boundDomainRecordSchema = z.object({
  type: z.string(),
  name: z.string(),
  value: z.string(),
  priority: z.number().nullish(),
  status: z.string().nullish(),
});

export const boundDomainSchema = z.object({
  id: z.string(),
  domain: z.string(),
  verified: z.boolean(),
  dkimVerified: z.boolean(),
  dmarc: z.boolean(),
  marketingReady: z.boolean(),
  records: z.array(boundDomainRecordSchema),
});

export const addBoundDomainSchema = z.object({ domain: z.string().min(1).max(255) });

export const boundSendingStatusSchema = z.object({
  tier: boundSendingTierSchema,
  dailyLimit: z.number().nullable(),
  sentToday: z.number(),
  paused: z.boolean(),
  pauseReason: nullableString,
  poolConfigured: z.boolean(),
  linkDomain: nullableString,
  monthlyAllowance: z.number().nullable(),
  sentThisMonth: z.number(),
});

export const boundPublishableKeySchema = z.object({
  id: z.string(),
  /** `bpk_` + 32 characters. Safe to embed in a page. */
  key: z.string(),
  topicIds: z.array(z.string()),
  allowedOrigins: z.array(z.string()).nullable(),
  label: nullableString,
  createdAt: timestamp,
});

export const createBoundPublishableKeySchema = z.object({
  topicIds: z.array(z.string()).min(1),
  allowedOrigins: z.array(z.string()).nullish(),
  label: z.string().max(255).nullish(),
});

export type BoundDomainRecord = z.infer<typeof boundDomainRecordSchema>;
export type BoundDomain = z.infer<typeof boundDomainSchema>;
export type AddBoundDomainInput = z.infer<typeof addBoundDomainSchema>;
export type BoundSendingStatus = z.infer<typeof boundSendingStatusSchema>;
export type BoundPublishableKey = z.infer<typeof boundPublishableKeySchema>;
export type CreateBoundPublishableKeyInput = z.infer<typeof createBoundPublishableKeySchema>;

// ── public JSON for the portal (`/public/bound/*`, no session) ──────────────

export const boundPublicWorkspaceSchema = z.object({
  name: z.string(),
  logoUrl: nullableString,
  color: nullableString,
});

export const boundPublicTopicSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: nullableString,
  subscribed: z.boolean(),
});

/** `GET /pages/unsubscribe/<t>` and `GET /pages/preferences/<t>`. */
export const boundPublicPageSchema = z.object({
  workspace: boundPublicWorkspaceSchema,
  /** Masked: j***@example.com. */
  email: z.string(),
  locale: nullableString,
  topic: z.object({ id: z.string(), name: z.string() }).nullable(),
  topics: z.array(boundPublicTopicSchema),
});

export const boundPublicUnsubscribeInputSchema = z.object({
  scope: z.enum(['topic', 'all']),
  reason: z.string().max(255).optional(),
});

export const boundPublicUnsubscribeResultSchema = z.object({ status: z.literal('unsubscribed') });

export const boundPublicPreferencesInputSchema = z.object({
  topics: z.array(z.object({ id: z.string(), subscribed: z.boolean() })),
});

export const boundPublicConfirmResultSchema = z.object({
  status: z.enum(['confirmed', 'expired', 'invalid']),
  workspace: boundPublicWorkspaceSchema.optional(),
  topics: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
});

export const boundPublicSubscribeInputSchema = z.object({
  key: z.string(),
  email: z.string().email(),
  firstName: z.string().optional(),
  lastName: z.string().optional(),
  topicIds: z.array(z.string()).optional(),
  consentText: z.string().optional(),
  /** Honeypot: must stay empty. */
  website: z.string().optional(),
});

export const boundPublicSubscribeResultSchema = z.object({ status: z.literal('pending') });

export type BoundPublicWorkspace = z.infer<typeof boundPublicWorkspaceSchema>;
export type BoundPublicTopic = z.infer<typeof boundPublicTopicSchema>;
export type BoundPublicPage = z.infer<typeof boundPublicPageSchema>;
export type BoundPublicUnsubscribeInput = z.infer<typeof boundPublicUnsubscribeInputSchema>;
export type BoundPublicUnsubscribeResult = z.infer<typeof boundPublicUnsubscribeResultSchema>;
export type BoundPublicPreferencesInput = z.infer<typeof boundPublicPreferencesInputSchema>;
export type BoundPublicConfirmResult = z.infer<typeof boundPublicConfirmResultSchema>;
export type BoundPublicSubscribeInput = z.infer<typeof boundPublicSubscribeInputSchema>;
export type BoundPublicSubscribeResult = z.infer<typeof boundPublicSubscribeResultSchema>;
