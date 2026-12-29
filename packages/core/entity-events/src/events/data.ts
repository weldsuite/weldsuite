/**
 * Per-event payload shapes.
 *
 * Each event carries a small, explicit, hand-declared interface — not a
 * type derived from a Drizzle schema. Decoupling from the DB on purpose:
 *
 *  - The wire shape is part of the *event contract* with subscribers
 *    (audit log, workflow engine, analytics, AI agents, realtime UI).
 *    Schema changes shouldn't silently mutate that contract.
 *  - Producers may flatten / rename fields before publishing (e.g. the
 *    publisher sees `firstName` + `lastName`, the event carries
 *    `fullName`).
 *  - Consumers can target this module without pulling `@weldsuite/db`
 *    into their type-only dependency graph.
 *
 * When the meaningful fields for an event change, edit the interface
 * here and update producers explicitly.
 *
 * Entities without a declared payload shape fall back to
 * `Record<string, unknown>` via `DataFor` — add a curated interface
 * below when the payload starts mattering downstream.
 */

import type { EntityType } from './index';

// ===========================================================================
// CRM
// ===========================================================================

export interface ContactEventData {
  id: string;
  firstName?: string | null;
  lastName?: string | null;
  fullName?: string | null;
  email?: string | null;
  phone?: string | null;
  customerId?: string | null;
  companyId?: string | null;
}

/** Same shape as Contact — "customer" is a contact flagged as customer. */
export type CustomerEventData = ContactEventData;

export interface PersonEventData {
  id: string;
  /** Optional — `deleted` only carries `id`. */
  firstName?: string | null;
  lastName?: string | null;
  fullName?: string | null;
  displayName?: string | null;
  email?: string | null;
  title?: string | null;
}

export interface CompanyEventData {
  id: string;
  /** Optional — the `deleted` action only carries `id`. */
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  website?: string | null;
  industry?: string | null;
  size?: string | null;
  status?: string | null;
}

export interface LeadEventData {
  id: string;
  email: string;
  firstName?: string | null;
  lastName?: string | null;
  title?: string | null;
  status: string;
  source?: string | null;
  ownerId?: string | null;
}

export interface OpportunityEventData {
  id: string;
  name: string;
  amount: string;
  currency?: string | null;
  stage: string;
  status: string;
  customerId?: string | null;
  pipelineId?: string | null;
  ownerId?: string | null;
  closeDate?: string | null;
}

export interface ActivityEventData {
  id: string;
  type: string;
  subject?: string | null;
  status?: string | null;
  contactId?: string | null;
  customerId?: string | null;
  assigneeId?: string | null;
  dueDate?: string | null;
}

export interface SupplierEventData {
  id: string;
  name: string;
  email?: string | null;
  phone?: string | null;
  website?: string | null;
}

// ===========================================================================
// Projects + tasks
// ===========================================================================

export interface ProjectEventData {
  id: string;
  name: string;
  status?: string | null;
  priority?: string | null;
  customerId?: string | null;
  ownerId?: string | null;
  startDate?: string | null;
  endDate?: string | null;
}

export interface TaskEventData {
  id: string;
  title: string;
  /**
   * Workspace-wide sequential task number, displayed as the bare number.
   * Carried on the event so realtime consumers can render the reference
   * without refetching. Null on pre-backfill rows.
   */
  number?: number | null;
  status?: string | null;
  priority?: string | null;
  projectId?: string | null;
  assigneeId?: string | null;
  dueDate?: string | null;
  parentTaskId?: string | null;
  customerId?: string | null;
}

export interface TimeEntryEventData {
  id: string;
  taskId?: string | null;
  projectId?: string | null;
  userId: string;
  duration: number;
  startedAt?: string | null;
  endedAt?: string | null;
  /** Billed cost for the entry, when a rate applies. Consumed by analytics-worker. */
  cost?: number;
}

export interface ProjectMemberEventData {
  id: string;
  projectId: string;
  userId: string;
  role?: string | null;
}

// ===========================================================================
// Helpdesk
// ===========================================================================

export interface TicketEventData {
  id: string;
  ticketNumber?: string | null;
  subject?: string | null;
  status?: string | null;
  priority?: string | null;
  channel?: string | null;
  assigneeId?: string | null;
  contactId?: string | null;
  departmentId?: string | null;
}

export interface ConversationEventData {
  id: string;
  conversationNumber?: string | null;
  subject?: string | null;
  status?: string | null;
  priority?: string | null;
  channel?: string | null;
  assigneeId?: string | null;
  contactId?: string | null;
  departmentId?: string | null;
}

export interface ConversationMessageEventData {
  id: string;
  conversationId: string;
  authorId?: string | null;
  authorType?: string | null;
  content?: string | null;
  isInternal?: boolean | null;
}

// ===========================================================================
// Mail
// ===========================================================================

export interface MailMessageEventData {
  id: string;
  accountId: string;
  subject?: string | null;
  from?: string | null;
  to?: string[] | null;
  conversationId?: string | null;
}

export interface MailAccountEventData {
  id: string;
  email: string;
  provider?: string | null;
  status?: string | null;
}

export interface MailLabelEventData {
  id: string;
  accountId: string;
  name: string;
}

export interface MailDraftEventData {
  id: string;
  accountId: string;
  subject?: string | null;
}

export interface MailFolderEventData {
  id: string;
  accountId: string;
  name: string;
  type?: string | null;
}

export interface MailSignatureEventData {
  id: string;
  name: string;
  isDefault?: boolean | null;
}

export interface MailGroupEventData {
  id: string;
  name: string;
  email: string;
  memberCount?: number;
  isActive?: boolean;
}

export interface MailAttachmentEventData {
  id: string;
  messageId: string;
  fileName: string;
}

export interface MailTemplateEventData {
  id: string;
  name: string;
  type?: string | null;
}

export interface MailRuleEventData {
  id: string;
  accountId: string;
  name: string;
  isActive?: boolean | null;
}

export interface MailDomainEventData {
  id: string;
  domainName: string;
  dnsStatus?: string | null;
  isPrimary?: boolean | null;
  catchAllEnabled?: boolean | null;
  catchAllAccountId?: string | null;
  /** `dmarc_failing`: WeldSuite's messages in the report, how many failed, and the share (per mille). */
  messages?: number;
  failed?: number;
  failedPermille?: number;
}

/** A sending source in a domain's DMARC reports, marked by the workspace (ADR MAIL-015). */
export interface MailDmarcSourceEventData {
  id: string;
  mailDomainId: string;
  sourceKey: string;
  mark: 'mine' | 'not_mine' | null;
}

export interface MailSecuritySettingsEventData {
  id: string;
  phishingProtection: 'relaxed' | 'standard' | 'strict';
}

// ===========================================================================
// Accounting
// ===========================================================================

export interface InvoiceEventData {
  id: string;
  invoiceNumber?: string | null;
  status: string;
  total: string;
  currency?: string | null;
  contactId?: string | null;
  customerId?: string | null;
  dueDate?: string | null;
  issueDate?: string | null;
}

export interface BillEventData {
  id: string;
  billNumber?: string | null;
  status: string;
  total: string;
  currency?: string | null;
  contactId?: string | null;
  supplierId?: string | null;
  dueDate?: string | null;
  issueDate?: string | null;
}

export interface BankTransactionEventData {
  id: string;
  bankAccountId: string;
  amount: string;
  description?: string | null;
  date?: string | null;
  status?: string | null;
}

export interface PaymentEventData {
  id: string;
  invoiceId?: string | null;
  billId?: string | null;
  amount: string;
  currency?: string | null;
  date?: string | null;
  method?: string | null;
}

// ===========================================================================
// Commerce
// ===========================================================================

export interface OrderEventData {
  id: string;
  orderNumber?: string | null;
  status?: string | null;
  total?: string | null;
  currency?: string | null;
  customerId?: string | null;
  customerEmail?: string | null;
  /** Where the order was placed (e.g. `commerce_portal`). */
  source?: string | null;
}

export interface ProductEventData {
  id: string;
  name: string;
  sku?: string | null;
  status?: string | null;
  price?: string | null;
  currency?: string | null;
}

// ===========================================================================
// WMS
// ===========================================================================

export interface InventoryEventData {
  id: string;
  productId: string;
  productName?: string | null;
  locationId?: string | null;
  quantity?: number | null;
  /**
   * On-hand before the change. Paired with `quantity` it lets a subscriber see
   * the direction and size of a move — a "stock fell below threshold" workflow
   * trigger needs the previous value to fire on the crossing rather than on
   * every write while stock sits low.
   */
  previousQuantity?: number | null;
  adjustmentType?: string | null;
}

// ===========================================================================
// Chat
// ===========================================================================

export interface ChatChannelEventData {
  id: string;
  name?: string | null;
  type?: string | null;
}

export interface ChatMessageEventData {
  id: string;
  channelId: string;
  authorId?: string | null;
  content?: string | null;
}

// ===========================================================================
// Workspace — workflows, notifications
// ===========================================================================

export interface WorkflowEventData {
  id: string;
  name: string;
  status?: string | null;
}

export interface WorkflowExecutionEventData {
  id: string;
  workflowId: string;
  status?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
}

export interface NotificationEventData {
  id: string;
  title: string;
  body?: string | null;
  category?: string | null;
  actionUrl?: string | null;
  entityType?: string | null;
  entityId?: string | null;
}

// ===========================================================================
// Host (domains, DNS, VoIP)
// ===========================================================================

export interface DomainEventData {
  id: string;
  name: string;
  status?: string | null;
}

export interface DnsRecordEventData {
  id: string;
  zoneId: string;
  name?: string | null;
  type?: string | null;
  value?: string | null;
}

export interface DnsZoneEventData {
  id: string;
  name: string;
  status?: string | null;
}

export interface EmailForwardEventData {
  id: string;
  domainId: string;
  source: string;
  destination?: string | null;
  enabled?: boolean | null;
  status?: string | null;
}

/** A forward of a WeldHost domain, with the host names it answers on. */
export interface DomainForwardEventData {
  id: string;
  domainId: string;
  hostnames: string[];
  targetUrl: string;
  statusCode: number;
  keepPath: boolean;
  status: string;
}

export interface DomainTransferEventData {
  id: string;
  domainName: string;
  type: 'incoming' | 'outgoing';
  status?: string | null;
}

export interface VoipPhoneNumberEventData {
  id: string;
  phoneNumber: string;
  status?: string | null;
  verificationStatus?: string | null;
  emergencyStatus?: string | null;
}

/** An identity, address or document a number is registered with at the carrier. */
export interface VoipRegistrationEventData {
  id: string;
  kind: 'identity' | 'address' | 'document';
  identityId?: string | null;
}

/** A customer's own phone system (SIP trunk / PBX) connected to WeldDesk. */
export interface SipTrunkEventData {
  id: string;
  name: string;
  provider?: string | null;
  status?: string | null;
}

// ===========================================================================
// WeldDrive (files + folders)
// ===========================================================================

export interface FileEventData {
  id: string;
  name: string;
  folderId?: string | null;
  fileType?: string | null;
  fileSize?: number | null;
  mimeType?: string | null;
  /** Resulting pin state, sent on the `pinned` action. */
  isPinned?: boolean;
  /** `shared` / `unshared`: the teammate (Clerk user id) and the role they got or lost. */
  userId?: string;
  role?: string;
  /** `shared`: the role the teammate had before, null for a new share. */
  previousRole?: string | null;
}

export interface FolderEventData {
  id: string;
  name: string;
  parentId?: string | null;
  /** Who besides the people it is shared with may open it (`updated`). */
  generalAccess?: string;
  /** `shared` / `unshared`: the teammate (Clerk user id) and the role they got or lost. */
  userId?: string;
  role?: string;
  /** `shared`: the role the teammate had before, null for a new share. */
  previousRole?: string | null;
}

/** A WeldSheets spreadsheet (the `sheets` table); its name lives on the drive file. */
export interface SheetEventData {
  id: string;
  /** The drive file (files.id) this spreadsheet is backed by. */
  fileId: string;
  name?: string;
  /** Latest committed revision (content updates). */
  revision?: number;
  updatedById?: string | null;
}

export interface SheetVersionEventData {
  id: string;
  /** The spreadsheet (sheets.id) this is a version of. */
  sheetId: string;
  /** Null for an automatic version (saved before a restore). */
  name: string | null;
  revision: number;
  createdById: string | null;
}

/** A WeldSlides deck (the `presentations` table); its name lives on the drive file. */
export interface PresentationEventData {
  id: string;
  /** The drive file (files.id) this deck is backed by. */
  fileId: string;
  name?: string;
  /** Latest committed revision (content updates). */
  revision?: number;
  /** Publication changes: `workspace`, `public`, or null when unpublished. */
  publication?: 'workspace' | 'public' | null;
  updatedById?: string | null;
}

export interface PresentationVersionEventData {
  id: string;
  /** The deck (presentations.id) this is a version of. */
  presentationId: string;
  /** Null for an automatic version (saved before a restore). */
  name: string | null;
  revision: number;
  createdById: string | null;
}

export interface PresentationShowEventData {
  id: string;
  presentationId: string;
  kind: 'audience' | 'meeting';
  status: 'live' | 'ended';
  /** The slide the show is on. */
  slideId?: string | null;
  /** The poll open right now, if any. */
  openPollId?: string | null;
  startedById: string | null;
}

/** An audience vote. Never carries who the respondent is beyond the name they typed. */
export interface PresentationPollResponseEventData {
  id: string;
  showId: string;
  pollId: string;
  slideId: string;
}

export interface BrandKitEventData {
  id: string;
  name: string;
  isDefault: boolean;
}

export interface BoardEventData {
  id: string;
  /** The drive file (files.id) this board is backed by. */
  fileId: string;
  name?: string;
  /** The WeldFlow project it belongs to. */
  projectId?: string | null;
  /** Latest committed revision (content updates). */
  revision?: number;
  updatedById?: string | null;
}

export interface BoardVersionEventData {
  id: string;
  /** The board (whiteboards.id) this is a version of. */
  boardId: string;
  /** Null for an automatic version (saved before a restore). */
  name: string | null;
  revision: number;
  createdById: string | null;
}

/** No name or place: photos are private to their owner. */
export interface PhotoEventData {
  /** The drive file (files.id) of the original. */
  id: string;
  kind: 'photo' | 'video';
}

/** No name: an album may be private. */
export interface PhotoAlbumEventData {
  id: string;
}

/** No addresses: these reach the whole workspace. */
export interface VpnOfficeEventData {
  id: string;
  name: string;
}

/** `approved` names the approval, `removed` the device. */
export interface VpnDeviceEventData {
  id: string;
  /** The office it is a gateway of; null for a person's device. */
  officeId: string | null;
}

/** What a connected table lists; never the records themselves. */
export interface SheetDataSourceEventData {
  id: string;
  sheetId: string;
  objectType: string;
  refresh: string;
  createdById: string;
}

/**
 * A WeldSign envelope (signing request). Ids, title and status only: field
 * values, signature images and access codes stay off the bus (EVT-005).
 */
export interface SignEnvelopeEventData {
  id: string;
  title?: string;
  status?: string;
  senderUserId?: string;
  /** The template a request was made from. */
  templateId?: string | null;
}

/** A WeldForms form: id, title, status and where it lives. The definition stays off the bus. */
export interface FormEventData {
  id: string;
  title?: string;
  status?: string;
  publicId?: string | null;
  /** Published version number (`published`). */
  version?: number;
  ownerUserId?: string;
}

/**
 * A WeldForms response. `answers` is keyed by field `ref`, with display
 * values; files, signatures and sensitive fields are left out (ADR
 * FORMS-004). `hidden` holds the hidden-field values.
 */
export interface FormResponseEventData {
  id: string;
  formId: string;
  formTitle?: string;
  number?: number | null;
  respondentEmail?: string | null;
  respondentUserId?: string | null;
  personId?: string | null;
  invitationId?: string | null;
  endingId?: string | null;
  score?: number | null;
  answers?: Record<string, string>;
  hidden?: Record<string, string>;
  submittedAt?: string | null;
}

/** A form folder, theme or integration: id, name/kind and the form it belongs to. */
export interface FormSupportEventData {
  id: string;
  formId?: string;
  name?: string;
  kind?: string;
  enabled?: boolean;
}

/** A WeldForms custom domain: never its ownership token. */
export interface FormDomainEventData {
  id: string;
  hostname: string;
  isPrimary: boolean;
  status: string;
  sslStatus: string | null;
  homeFormPublicId: string | null;
}

/** A personal invitation: who, for which form, and whether it was a reminder. */
export interface FormInvitationEventData {
  id: string;
  formId: string;
  email?: string;
  personId?: string | null;
  reminder?: boolean;
}

/** A WeldSign template: id and title only. */
export interface SignTemplateEventData {
  id: string;
  title?: string;
}

/**
 * A WeldPanel project: id, name, kind and status. The project token and its
 * settings stay off the bus.
 */
export interface PanelProjectEventData {
  id: string;
  name?: string;
  kind?: string;
  status?: string;
}

/** A WeldPanel report: id, name, kind, visibility and project. The query spec stays off the bus. */
export interface PanelReportEventData {
  id: string;
  projectId?: string;
  name?: string;
  kind?: string;
  visibility?: string;
}

export interface PanelDashboardEventData {
  id: string;
  projectId?: string;
  name?: string;
  visibility?: string;
}

export interface PanelCohortEventData {
  id: string;
  projectId?: string;
  name?: string;
}

export interface PanelEventDefinitionEventData {
  id: string;
  projectId?: string;
  kind?: string;
  name?: string;
  hidden?: boolean;
  verified?: boolean;
}

export interface PanelEventDefinitionEventData {
  id: string;
  projectId?: string;
  kind?: string;
  name?: string;
  hidden?: boolean;
  verified?: boolean;
}

export interface PanelHeatmapPageEventData {
  id: string;
  projectId?: string;
  name?: string;
  urlPattern?: string;
}

export interface PanelKeyEventData {
  id: string;
  projectId?: string;
  name?: string;
  /** The key's visible start (`wps_ab12…`), never the key. */
  prefix?: string;
}

export interface MergeTeamEventData {
  id: string;
  key?: string;
  name?: string;
}

export interface MergeIssueEventData {
  id: string;
  teamId?: string;
  /** `PLAT-209`. */
  key?: string;
  title?: string;
  status?: string;
  priority?: number;
  assigneeUserId?: string | null;
  /** Set when a pull request's sync moved the issue (`opened`, `ready_for_review`, `merged`). */
  movedByPullRequestId?: string | null;
  /** The WeldAgent agent the issue is assigned to (`agent_assigned`). */
  agentId?: string | null;
}

export interface MergeCommentEventData {
  id: string;
  issueId?: string;
  authorUserId?: string;
}

export interface MergeConnectionEventData {
  id: string;
  provider?: string;
  accountLogin?: string | null;
  status?: string;
}

export interface MergeRepositoryEventData {
  id: string;
  connectionId?: string;
  provider?: string;
  fullName?: string;
  teamId?: string | null;
}

export interface MergeReleaseEventData {
  id: string;
  teamId?: string;
  repositoryId?: string;
  name?: string;
  version?: string | null;
  status?: string;
  /** `shipped`: what the release carried. */
  pullRequestIds?: string[];
  issueIds?: string[];
  deskTicketIds?: string[];
}

export interface MergeRecordLinkEventData {
  id: string;
  issueId?: string;
  recordType?: string;
  recordId?: string;
}

export interface MergeChatSubscriptionEventData {
  id: string;
  channelId?: string;
  teamId?: string | null;
  repositoryId?: string | null;
  events?: string[];
}

export interface MergePullRequestEventData {
  id: string;
  repositoryId?: string;
  provider?: string;
  number?: number;
  title?: string;
  state?: string;
  draft?: boolean;
  url?: string;
  authorLogin?: string | null;
  /** Issues linked to the pull request after this sync. */
  issueIds?: string[];
}

export interface DocEventData {
  id: string;
  /** The drive file (files.id) this document is backed by. */
  fileId: string;
  name?: string;
  /** Latest committed revision (WeldDocs content updates). */
  revision?: number;
  updatedById?: string | null;
}

export interface DocVersionEventData {
  id: string;
  /** The document (docs.id) this is a version of. */
  docId: string;
  /** Null for an automatic version (saved before a restore). */
  name: string | null;
  revision: number;
  createdById: string | null;
}

// ===========================================================================
// Calendar + meetings
// ===========================================================================

export interface CalendarEventEventData {
  id: string;
  title?: string | null;
  startAt?: string | null;
  endAt?: string | null;
  calendarId?: string | null;
}

export interface MeetingEventData {
  id: string;
  title?: string | null;
  status?: string | null;
  startAt?: string | null;
  hostId?: string | null;
}

// ===========================================================================
// WeldData (lead database)
// ===========================================================================

export interface WelddataListEventData {
  id: string;
  name?: string | null;
  /** Number of leads saved in a `members_added` event. */
  count?: number | null;
}

export interface WelddataLeadEventData {
  id: string;
  listId?: string | null;
  kind?: string | null;
  name?: string | null;
  email?: string | null;
  companyName?: string | null;
  /** CRM ids stamped on `converted`. */
  convertedPersonId?: string | null;
  convertedCompanyId?: string | null;
}

export interface WelddataColumnEventData {
  id: string;
  listId?: string | null;
  name?: string | null;
  type?: string | null;
  /** Number of leads queued on a `run` event. */
  count?: number | null;
}

// ===========================================================================
// WeldBound (email marketing to people who opted in)
// ===========================================================================

/** A campaign (`bound_campaigns`). `deleted` only carries `id`. */
export interface BoundCampaignEventData {
  id: string;
  name?: string | null;
  /** draft, scheduled, sending, paused, sent, cancelled or failed. */
  status?: string | null;
  topicId?: string | null;
  subject?: string | null;
  scheduledAt?: string | null;
  /** `paused`: the reason, set when the automatic pause stopped it. */
  pauseReason?: string | null;
  recipientsTotal?: number | null;
}

/**
 * A person's subscription to one topic (`bound_subscriptions`). Never the
 * consent IP address or user agent.
 */
export interface BoundSubscriptionEventData {
  id: string;
  personId: string;
  topicId: string;
  email?: string | null;
  status: 'pending' | 'subscribed' | 'unsubscribed' | 'cleaned' | 'complained';
  /** form, api, import, checkout, manual, preference_centre or connect. */
  source?: string | null;
}

/** A subscription topic (`bound_topics`). `deleted` archives it. */
export interface BoundTopicEventData {
  id: string;
  name?: string | null;
  isDefault?: boolean | null;
}

export interface BoundTemplateEventData {
  id: string;
  name?: string | null;
}

/** A finished contact import (`bound_imports`) and its counts. */
export interface BoundImportEventData {
  id: string;
  fileName: string;
  status: 'completed' | 'failed';
  topicIds: string[];
  totalRows: number;
  createdCount: number;
  updatedCount: number;
  skippedCount: number;
  errorCount: number;
}

// ---------------------------------------------------------------------------
// Entity → payload map
// ---------------------------------------------------------------------------

export interface EntityEventData {
  // CRM
  contact: ContactEventData;
  customer: CustomerEventData;
  person: PersonEventData;
  company: CompanyEventData;
  lead: LeadEventData;
  opportunity: OpportunityEventData;
  activity: ActivityEventData;
  supplier: SupplierEventData;

  // Projects + tasks
  project: ProjectEventData;
  project_task: TaskEventData;
  project_member: ProjectMemberEventData;
  project_time_entry: TimeEntryEventData;
  task: TaskEventData;
  personal_task: TaskEventData;
  time_entry: TimeEntryEventData;

  // Helpdesk
  ticket: TicketEventData;
  helpdesk_ticket: TicketEventData;
  conversation: ConversationEventData;
  helpdesk_conversation: ConversationEventData;
  helpdesk_conversation_message: ConversationMessageEventData;

  // Mail
  email: MailMessageEventData;
  mail_account: MailAccountEventData;
  mail_attachment: MailAttachmentEventData;
  mail_domain: MailDomainEventData;
  mail_dmarc_source: MailDmarcSourceEventData;
  mail_draft: MailDraftEventData;
  mail_folder: MailFolderEventData;
  mail_label: MailLabelEventData;
  mail_security_settings: MailSecuritySettingsEventData;
  mail_signature: MailSignatureEventData;
  mail_group: MailGroupEventData;
  email_rule: MailRuleEventData;
  email_template: MailTemplateEventData;

  // Accounting
  invoice: InvoiceEventData;
  bill: BillEventData;
  bank_transaction: BankTransactionEventData;
  payment: PaymentEventData;

  // Commerce
  order: OrderEventData;
  commerce_order: OrderEventData;
  product: ProductEventData;

  // WMS
  inventory: InventoryEventData;
  wms_inventory: InventoryEventData;

  // Chat
  chat_channel: ChatChannelEventData;
  chat_message: ChatMessageEventData;

  // Workspace
  workflow: WorkflowEventData;
  workflow_execution: WorkflowExecutionEventData;
  notification: NotificationEventData;

  // Host
  domain: DomainEventData;
  dns_record: DnsRecordEventData;
  dns_zone: DnsZoneEventData;
  email_forward: EmailForwardEventData;
  domain_forward: DomainForwardEventData;
  domain_transfer: DomainTransferEventData;
  voip_phone_number: VoipPhoneNumberEventData;
  voip_registration: VoipRegistrationEventData;
  sip_trunk: SipTrunkEventData;

  // WeldDrive
  file: FileEventData;
  folder: FolderEventData;
  doc: DocEventData;
  doc_version: DocVersionEventData;

  // WeldSheets
  sheet: SheetEventData;
  sheet_version: SheetVersionEventData;
  sheet_data_source: SheetDataSourceEventData;

  // WeldSlides
  presentation: PresentationEventData;
  presentation_version: PresentationVersionEventData;
  presentation_show: PresentationShowEventData;
  presentation_poll_response: PresentationPollResponseEventData;
  brand_kit: BrandKitEventData;

  // WeldPhotos
  photo: PhotoEventData;
  photo_album: PhotoAlbumEventData;
  // WeldVPN
  vpn_office: VpnOfficeEventData;
  vpn_device: VpnDeviceEventData;
  // WeldBoard
  board: BoardEventData;
  board_version: BoardVersionEventData;

  // WeldSign
  sign_envelope: SignEnvelopeEventData;
  sign_template: SignTemplateEventData;

  // WeldForms
  form: FormEventData;
  form_response: FormResponseEventData;
  form_folder: FormSupportEventData;
  form_theme: FormSupportEventData;
  form_integration: FormSupportEventData;
  form_invitation: FormInvitationEventData;
  form_domain: FormDomainEventData;

  // WeldPanel
  panel_project: PanelProjectEventData;
  panel_report: PanelReportEventData;
  panel_dashboard: PanelDashboardEventData;
  panel_cohort: PanelCohortEventData;
  panel_event_definition: PanelEventDefinitionEventData;
  panel_heatmap_page: PanelHeatmapPageEventData;
  panel_key: PanelKeyEventData;

  // WeldMerge
  merge_team: MergeTeamEventData;
  merge_issue: MergeIssueEventData;
  merge_comment: MergeCommentEventData;
  merge_connection: MergeConnectionEventData;
  merge_repository: MergeRepositoryEventData;
  merge_pull_request: MergePullRequestEventData;
  merge_release: MergeReleaseEventData;
  merge_record_link: MergeRecordLinkEventData;
  merge_chat_subscription: MergeChatSubscriptionEventData;

  // Calendar + meetings
  calendar_event: CalendarEventEventData;
  meeting: MeetingEventData;

  // WeldData (lead database)
  welddata_list: WelddataListEventData;
  welddata_lead: WelddataLeadEventData;
  welddata_column: WelddataColumnEventData;

  // WeldBound
  bound_campaign: BoundCampaignEventData;
  bound_subscription: BoundSubscriptionEventData;
  bound_topic: BoundTopicEventData;
  bound_template: BoundTemplateEventData;
  bound_import: BoundImportEventData;
}

/**
 * Resolves to the declared payload shape for an entity, or a permissive
 * `Record<string, unknown>` fallback when no curated interface exists.
 *
 * Add a hand-declared interface above + an `EntityEventData` entry when
 * the payload contract starts mattering downstream.
 */
export type DataFor<E extends EntityType> = E extends keyof EntityEventData
  ? EntityEventData[E]
  : Record<string, unknown>;
