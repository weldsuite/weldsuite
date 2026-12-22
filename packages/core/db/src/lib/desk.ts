/**
 * WeldDesk conversation + message helpers.
 *
 * appendDeskMessage is the only writer for desk_messages and for
 * desk_conversations.state / waitingSince / lastMessage*, and for the
 * reporting times (firstResponse*, resolvedAt, resolutionSeconds).
 * updateDeskConversationAttributes is the only writer of the ticket fields
 * (type, priority, tags, team, custom fields). The SLA clocks and the sla*
 * summary columns are written by refreshDeskSla (./desk-sla), which
 * appendDeskMessage calls. Callers inject generateId so workers keep their
 * own id format.
 */

import { and, desc, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { TenantDb } from './any-db';
import {
  validateCustomFieldValue,
  type CustomFieldDefinitionLike,
  type CustomFieldValidationResult,
} from '@weldsuite/app-api-client/schemas/custom-fields';
import * as schema from '../schema';
import type { IdGenerator } from './mail-contacts';
import {
  getDefinitionsForTicket,
  getValuesForEntity,
  setValues,
  CustomFieldValidationError,
  type CustomFieldDefinitionRow,
  type CustomFieldMap,
} from './custom-field-values';
import type {
  DeskChannel,
  DeskConversation,
  DeskConversationState,
  DeskPriority,
} from '../schema/desk-conversations';
import type {
  DeskAttributeChange,
  DeskAuthorType,
  DeskMessage,
  DeskMessageAttachment,
  DeskMessageKind,
  DeskMessageMetadata,
} from '../schema/desk-messages';
import type { DeskVisitor } from '../schema/desk-visitors';
import { asText } from '@weldsuite/text';
import { refreshDeskSla, type DeskSlaRefreshResult } from './desk-sla';
import { deskMatrixChanges, type DeskMatrixInput } from './desk-priority-matrix';
import { deskMergeFollowUpTarget } from './desk-merge-target';

export type { DeskConversation, DeskMessage, DeskVisitor };

type AnyDb = TenantDb;

const conversations = schema.deskConversations;
const messages = schema.deskMessages;
const visitors = schema.deskVisitors;

export class DeskConversationNotFoundError extends Error {
  constructor(readonly conversationId: string) {
    super(`Conversation '${conversationId}' not found`);
    this.name = 'DeskConversationNotFoundError';
  }
}

/** An append with a fixed `messageId` found that message on the timeline already; nothing was written. */
export class DeskMessageExistsError extends Error {
  constructor(readonly messageId: string) {
    super(`Message '${messageId}' exists already`);
    this.name = 'DeskMessageExistsError';
  }
}

/** Postgres undefined-table / undefined-column (migration 0185 not applied). */
export function isDeskSchemaMissing(err: unknown): boolean {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? asText((err as { code: unknown }).code)
      : '';
  if (code === '42P01' || code === '42703') return true;
  const msg = err instanceof Error ? err.message : asText(err);
  return saysDoesNotExist(msg, 'column') || saysDoesNotExist(msg, 'relation');
}

/**
 * Whether a line of `msg` reads `<subject> … does not exist`, case aside, as
 * Postgres words a missing column or relation: what `/column .+ does not
 * exist/i` tests, found by position, since that pattern rescans the rest of
 * the line from every `column ` in it.
 */
function saysDoesNotExist(msg: string, subject: string): boolean {
  const head = `${subject} `;
  return msg
    .toLowerCase()
    .split(/[\n\r\u2028\u2029]/)
    .some((line) => {
      const at = line.indexOf(head);
      return at !== -1 && line.lastIndexOf(' does not exist') > at + head.length;
    });
}

/**
 * The driver errors in `err`'s cause chain. Drizzle wraps them in a
 * `DrizzleQueryError` whose message is the SQL and its params, so the wrapper
 * itself is skipped: request text must not read as a Postgres error.
 */
function driverErrors(err: unknown): Array<Record<string, unknown>> {
  const found: Array<Record<string, unknown>> = [];
  let current: unknown = err;
  for (let depth = 0; current && typeof current === 'object' && depth < 5; depth++) {
    const e = current as Record<string, unknown>;
    const isWrapper =
      e.name === 'DrizzleQueryError' || (typeof e.message === 'string' && e.message.startsWith('Failed query:'));
    if (!isWrapper) found.push(e);
    current = e.cause;
  }
  return found;
}

/** A unique index rejected the write; with `constraint`, that index in particular. */
export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  return driverErrors(err).some((e) => {
    const message = asText(e.message);
    if (asText(e.code) !== '23505' && !/duplicate key value/i.test(message)) return false;
    if (!constraint) return true;
    return e.constraint === constraint || e.constraint_name === constraint || message.includes(constraint);
  });
}

const EXTERNAL_ID_INDEX = 'desk_conversations_external_id_uidx';

/** Another conversation already carries this external id (two deliveries raced). */
export class DeskExternalIdTakenError extends Error {
  constructor(readonly externalId: string) {
    super(`A conversation with external id '${externalId}' already exists`);
    this.name = 'DeskExternalIdTakenError';
  }
}

function previewOf(body: string | null | undefined): string | null {
  if (!body) return null;
  const trimmed = body.replace(/\s+/g, ' ').trim();
  return trimmed.length > 200 ? `${trimmed.slice(0, 197)}…` : trimmed;
}

/** List preview for a message that is only files: "📎 name" (+N more). */
function attachmentPreviewOf(attachments: DeskMessageAttachment[] | undefined): string | null {
  const [first] = attachments ?? [];
  if (!first || !attachments) return null;
  const more = attachments.length > 1 ? ` +${attachments.length - 1}` : '';
  return previewOf(`📎 ${first.name}${more}`);
}

async function nextConversationNumber(db: AnyDb): Promise<number> {
  const result = await db.execute<{ next: number }>(
    sql`SELECT COALESCE(MAX(${conversations.conversationNumber}), 0) + 1 AS next FROM ${conversations}`,
  );
  const rows =
    (result as unknown as { rows?: Array<{ next: number }> }).rows ??
    (result as unknown as Array<{ next: number }>);
  return Number(rows?.[0]?.next ?? 1);
}

export async function upsertDeskVisitor(
  db: AnyDb,
  input: {
    id: string;
    name?: string | null;
    email?: string | null;
    phone?: string | null;
    widgetId?: string | null;
  },
): Promise<DeskVisitor> {
  const now = new Date();
  const existing = await db
    .select()
    .from(visitors)
    .where(eq(visitors.id, input.id))
    .limit(1);

  if (existing[0]) {
    const [updated] = await db
      .update(visitors)
      .set({
        lastSeenAt: now,
        updatedAt: now,
        name: input.name !== undefined ? input.name : existing[0].name,
        email: input.email !== undefined ? input.email : existing[0].email,
        phone: input.phone !== undefined ? input.phone : existing[0].phone,
        widgetId: input.widgetId !== undefined ? input.widgetId : existing[0].widgetId,
      })
      .where(eq(visitors.id, input.id))
      .returning();
    return updated ?? existing[0];
  }

  const [created] = await db
    .insert(visitors)
    .values({
      id: input.id,
      createdAt: now,
      updatedAt: now,
      lastSeenAt: now,
      name: input.name ?? null,
      email: input.email ?? null,
      phone: input.phone ?? null,
      widgetId: input.widgetId ?? null,
    })
    .returning();
  if (!created) throw new Error(`Desk visitor '${input.id}' was not created`);
  return created;
}

export interface CreateDeskConversationInput {
  generateId: IdGenerator;
  channel?: DeskChannel;
  /** Null for a conversation nobody can answer in the widget (API, workflow, agent). */
  visitorId: string | null;
  name?: string | null;
  email?: string | null;
  contactId?: string | null;
  title?: string | null;
  body: string;
  attachments?: DeskMessageAttachment[];
  authorType?: DeskAuthorType;
  authorId?: string | null;
  metadata?: DeskMessageMetadata;
  /**
   * Ticket fields a request starts with (the help-center request form). The
   * caller checks they exist and are active; later changes go through
   * updateDeskConversationAttributes.
   */
  ticketTypeId?: string | null;
  priority?: DeskPriority | null;
  departmentId?: string | null;
  /** Throws DeskExternalIdTakenError when another conversation has it. */
  externalId?: string | null;
}

export async function createDeskConversation(
  db: AnyDb,
  input: CreateDeskConversationInput,
): Promise<AppendDeskMessageResult> {
  const id = input.generateId('dconv');
  const now = new Date();
  const authorType: DeskAuthorType = input.authorType ?? 'visitor';
  const title = input.title ?? previewOf(input.body);

  // conversation_number is MAX+1 under a unique index, so two conversations
  // started in the same instant collide. Retry with a fresh number instead of
  // failing the visitor's first message.
  for (let attempt = 0; ; attempt++) {
    const conversationNumber = await nextConversationNumber(db);
    try {
      await db.insert(conversations).values({
        id,
        createdAt: now,
        updatedAt: now,
        conversationNumber,
        title,
        state: 'open',
        channel: input.channel ?? 'messenger',
        visitorId: input.visitorId,
        name: input.name ?? null,
        email: input.email ?? null,
        contactId: input.contactId ?? null,
        assigneeId: null,
        ticketTypeId: input.ticketTypeId ?? null,
        priority: input.priority ?? null,
        departmentId: input.departmentId ?? null,
        waitingSince: authorType === 'visitor' ? now : null,
        lastMessageAt: now,
        lastMessagePreview: previewOf(input.body),
        externalId: input.externalId ?? null,
      });
      break;
    } catch (err) {
      if (input.externalId && isUniqueViolation(err, EXTERNAL_ID_INDEX)) {
        throw new DeskExternalIdTakenError(input.externalId);
      }
      if (attempt >= 4 || !isUniqueViolation(err)) throw err;
    }
  }

  return appendDeskMessage(db, {
    generateId: input.generateId,
    conversationId: id,
    kind: 'message',
    authorType,
    authorId: input.authorId ?? input.visitorId,
    body: input.body,
    attachments: input.attachments,
    metadata: input.metadata,
  });
}

export interface AppendDeskMessageInput {
  generateId: IdGenerator;
  conversationId: string;
  kind: DeskMessageKind;
  authorType: DeskAuthorType;
  authorId?: string | null;
  body?: string | null;
  attachments?: DeskMessageAttachment[];
  metadata?: DeskMessageMetadata;
  /** Required when kind=event and eventType is assigned. */
  assigneeId?: string | null;
  /**
   * The message's id, for an entry the timeline may hold once: a second
   * append with the same id writes nothing and throws DeskMessageExistsError.
   * The primary key decides, so two appends at the same time cannot both win.
   */
  messageId?: string;
}

/** Conversation columns that a new message or event can change. */
interface DeskConversationProgress {
  state: DeskConversationState;
  waitingSince: Date | null;
  assigneeId: string | null;
  lastMessageAt: Date | null;
  lastMessagePreview: string | null;
}

function progressOf(current: DeskConversation): DeskConversationProgress {
  return {
    state: current.state,
    waitingSince: current.waitingSince,
    assigneeId: current.assigneeId,
    lastMessageAt: current.lastMessageAt,
    lastMessagePreview: current.lastMessagePreview,
  };
}

/** Progress after a visitor/agent/bot chat message. */
function progressAfterMessage(
  current: DeskConversation,
  input: AppendDeskMessageInput,
  now: Date,
): DeskConversationProgress {
  const next: DeskConversationProgress = {
    ...progressOf(current),
    lastMessageAt: now,
    lastMessagePreview:
      previewOf(input.body) ?? attachmentPreviewOf(input.attachments) ?? current.lastMessagePreview,
  };
  if (input.authorType === 'visitor') {
    next.waitingSince = now;
    if (current.state === 'closed') next.state = 'open';
  } else if (input.authorType === 'agent' || input.authorType === 'bot') {
    next.waitingSince = null;
  }
  return next;
}

/** Progress after a conversation event (closed / reopened / assigned / unassigned). */
function progressAfterEvent(
  current: DeskConversation,
  input: AppendDeskMessageInput,
): DeskConversationProgress {
  const next = progressOf(current);
  switch (input.metadata?.eventType) {
    case 'closed':
      next.state = 'closed';
      next.waitingSince = null;
      break;
    case 'reopened':
      next.state = 'open';
      break;
    case 'assigned':
      next.assigneeId = input.assigneeId ?? input.metadata?.assigneeId ?? null;
      break;
    case 'unassigned':
      next.assigneeId = null;
      break;
  }
  return next;
}

function nextConversationProgress(
  current: DeskConversation,
  input: AppendDeskMessageInput,
  now: Date,
): DeskConversationProgress {
  if (input.kind === 'message') return progressAfterMessage(current, input, now);
  if (input.kind === 'event') return progressAfterEvent(current, input);
  return progressOf(current);
}

export interface AppendDeskMessageResult {
  conversation: DeskConversation;
  message: DeskMessage;
  /**
   * When an SLA clock of this conversation next needs the sweep (a warning or
   * breach coming due), or null. Callers copy it into the D1 due index
   * (`markWorkspaceDue(…, 'desk_sla', …)`).
   */
  slaCheckAt: Date | null;
}

/**
 * Append to the timeline and move the conversation's state with it. Also
 * re-derives the SLA clocks (refreshDeskSla) when the append can move one.
 */
export async function appendDeskMessage(
  db: AnyDb,
  input: AppendDeskMessageInput,
): Promise<AppendDeskMessageResult> {
  const [found] = await db
    .select()
    .from(conversations)
    .where(eq(conversations.id, input.conversationId))
    .limit(1);

  if (!found) {
    throw new DeskConversationNotFoundError(input.conversationId);
  }
  // A customer's message on a merged duplicate lands on the conversation it
  // was merged into (reopening it like any customer message would), when that
  // customer can see the kept one; otherwise it stays on the duplicate.
  const isCustomerMessage = input.kind === 'message' && input.authorType === 'visitor';
  const current = isCustomerMessage && found.mergedIntoId ? await deskMergeFollowUpTarget(db, found) : found;

  const now = new Date();
  const next = nextConversationProgress(current, input, now);
  // The owner is written back only by an event that changes it. Every other
  // append would put the value read above back over a claim another request
  // (auto-assignment runs right after a visitor message) made in between.
  const eventType = input.kind === 'event' ? input.metadata?.eventType : undefined;
  const ownerPatch =
    eventType === 'assigned' || eventType === 'unassigned' ? { assigneeId: next.assigneeId } : {};

  const messageId = input.messageId ?? input.generateId('dmsg');
  const assigneePatch = input.assigneeId !== undefined ? { assigneeId: input.assigneeId } : null;
  const metadata: DeskMessageMetadata | null = input.metadata
    ? { ...input.metadata, ...assigneePatch }
    : assigneePatch;

  const [message] = await db
    .insert(messages)
    .values({
      id: messageId,
      createdAt: now,
      conversationId: current.id,
      kind: input.kind,
      body: input.body ?? null,
      authorType: input.authorType,
      authorId: input.authorId ?? null,
      attachments: input.attachments ?? null,
      metadata,
    })
    .onConflictDoNothing({ target: messages.id })
    .returning();
  if (!message && input.messageId) throw new DeskMessageExistsError(messageId);

  const times = await reportingTimesAfter(db, current, next, input, now);

  const [updated] = await db
    .update(conversations)
    .set({
      updatedAt: now,
      state: next.state,
      waitingSince: next.waitingSince,
      ...ownerPatch,
      lastMessageAt: next.lastMessageAt,
      lastMessagePreview: next.lastMessagePreview,
      ...times,
    })
    .where(eq(conversations.id, current.id))
    .returning();

  if (!message || !updated) throw new DeskConversationNotFoundError(current.id);
  const sla = movesDeskSla(input) ? await refreshDeskSlaQuietly(db, updated, input.generateId) : null;
  return { conversation: sla?.conversation ?? updated, message, slaCheckAt: sla?.nextCheckAt ?? null };
}

// ---------------------------------------------------------------------------
// Reporting times (ADR DESK-011)
//
// Calendar time, measured where the timeline moves:
//   - first response: the first agent reply. Its seconds run from the
//     visitor's first message; a conversation the team started has none
//     (the same rule as the first_response SLA clock).
//   - resolution: the close that ends the conversation as it stands, counted
//     from its first message. Reopening clears it; the next close sets it.
// Bot and system messages never count as a response.
// ---------------------------------------------------------------------------

type DeskReportingTimes = Partial<
  Pick<DeskConversation, 'firstResponseAt' | 'firstResponseSeconds' | 'resolvedAt' | 'resolutionSeconds'>
>;

/** Whole seconds from `from` to `to`, never negative. */
export function deskSecondsBetween(from: Date, to: Date): number {
  return Math.floor(Math.max(0, to.getTime() - from.getTime()) / 1000);
}

/**
 * The first response as the timeline has it. Read from the messages rather
 * than assumed to be this append, so a conversation answered before the
 * columns existed gets its real first reply, not the latest one.
 */
async function firstResponseOf(db: AnyDb, conversationId: string): Promise<DeskReportingTimes> {
  const [row] = await db
    .select({
      firstVisitor: sql`min(${messages.createdAt}) filter (where ${messages.authorType} = 'visitor')`.mapWith(
        messages.createdAt,
      ),
      firstAgent: sql`min(${messages.createdAt}) filter (where ${messages.authorType} = 'agent')`.mapWith(
        messages.createdAt,
      ),
    })
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), eq(messages.kind, 'message')));
  const firstAgent = row?.firstAgent ?? null;
  if (!firstAgent) return {};
  const firstVisitor = row?.firstVisitor ?? null;
  const visitorSpokeFirst = firstVisitor !== null && firstVisitor.getTime() <= firstAgent.getTime();
  return {
    firstResponseAt: firstAgent,
    firstResponseSeconds: visitorSpokeFirst ? deskSecondsBetween(firstVisitor, firstAgent) : null,
  };
}

async function reportingTimesAfter(
  db: AnyDb,
  current: DeskConversation,
  next: DeskConversationProgress,
  input: AppendDeskMessageInput,
  now: Date,
): Promise<DeskReportingTimes> {
  const times: DeskReportingTimes = {};
  if (input.kind === 'message' && input.authorType === 'agent' && !current.firstResponseAt) {
    Object.assign(times, await firstResponseOf(db, current.id));
  }
  if (current.state !== 'closed' && next.state === 'closed') {
    times.resolvedAt = now;
    times.resolutionSeconds = deskSecondsBetween(current.createdAt, now);
  } else if (current.state === 'closed' && next.state !== 'closed') {
    times.resolvedAt = null;
    times.resolutionSeconds = null;
  }
  return times;
}

/**
 * Appends that can start, stop, pause or retarget an SLA clock. Assignment
 * counts: a policy can have a condition on the assignee.
 */
const SLA_EVENTS = new Set<string>(['closed', 'reopened', 'attributes_changed', 'assigned', 'unassigned']);

function movesDeskSla(input: AppendDeskMessageInput): boolean {
  if (input.kind === 'message') return input.authorType === 'visitor' || input.authorType === 'agent';
  return input.kind === 'event' && SLA_EVENTS.has(input.metadata?.eventType ?? '');
}

/** SLA bookkeeping never fails the message it follows (e.g. migration not applied yet). */
async function refreshDeskSlaQuietly(
  db: AnyDb,
  conversation: DeskConversation,
  generateId: IdGenerator,
): Promise<DeskSlaRefreshResult | null> {
  try {
    return await refreshDeskSla(db, conversation, { generateId });
  } catch (err) {
    console.warn(`[desk-sla] refresh of ${conversation.id} failed:`, err);
    return null;
  }
}

export const DESK_RATING_MIN = 1;
export const DESK_RATING_MAX = 5;

/** Why a rating was refused: the conversation is still open, or it was rated already. */
export class DeskRatingRejectedError extends Error {
  constructor(readonly reason: 'not_closed' | 'already_rated') {
    super(reason === 'not_closed' ? 'Only a closed conversation can be rated' : 'This conversation was already rated');
    this.name = 'DeskRatingRejectedError';
  }
}

export interface RateDeskConversationInput {
  generateId: IdGenerator;
  conversationId: string;
  /** Who rated: the widget visitor id. */
  authorId: string | null;
  rating: number;
  comment?: string | null;
}

/**
 * Store the visitor's CSAT answer on a closed conversation and put it on the
 * timeline as a `rated` event. One rating per conversation: the update only
 * lands while rated_at is still empty, so a double submit can't rate twice.
 */
export async function rateDeskConversation(
  db: AnyDb,
  input: RateDeskConversationInput,
): Promise<AppendDeskMessageResult> {
  if (!Number.isInteger(input.rating) || input.rating < DESK_RATING_MIN || input.rating > DESK_RATING_MAX) {
    throw new RangeError(`Rating must be a whole number from ${DESK_RATING_MIN} to ${DESK_RATING_MAX}`);
  }
  const [current] = await db
    .select()
    .from(conversations)
    .where(eq(conversations.id, input.conversationId))
    .limit(1);
  if (!current) throw new DeskConversationNotFoundError(input.conversationId);
  if (current.state !== 'closed') throw new DeskRatingRejectedError('not_closed');
  if (current.ratedAt) throw new DeskRatingRejectedError('already_rated');

  const comment = input.comment?.trim() || null;
  const now = new Date();
  const [rated] = await db
    .update(conversations)
    .set({ rating: input.rating, ratingComment: comment, ratedAt: now, updatedAt: now })
    .where(and(eq(conversations.id, input.conversationId), isNull(conversations.ratedAt)))
    .returning({ id: conversations.id });
  if (!rated) throw new DeskRatingRejectedError('already_rated');

  return appendDeskMessage(db, {
    generateId: input.generateId,
    conversationId: input.conversationId,
    kind: 'event',
    authorType: 'visitor',
    authorId: input.authorId,
    metadata: { eventType: 'rated', rating: input.rating, ratingComment: comment },
  });
}

// ---------------------------------------------------------------------------
// Ticket fields
//
// The conversation is the ticket. Its type (helpdesk_ticket_types), priority,
// tags, team (helpdesk_departments) and the type's custom fields are set here
// and nowhere else, and every change lands on the timeline as an internal
// `attributes_changed` event.
// ---------------------------------------------------------------------------

/** custom_field_values.entity_type for a conversation's ticket fields. */
export const DESK_CONVERSATION_FIELD_ENTITY = 'desk_conversation';

export const DESK_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const satisfies readonly DeskPriority[];
export const DESK_MAX_TAGS = 20;
export const DESK_MAX_TAG_LENGTH = 50;

/** Why an attribute change was refused; routes answer 400 with `message`. */
export class DeskAttributeRejectedError extends Error {
  constructor(
    readonly field: 'ticketTypeId' | 'departmentId' | 'customFields',
    message: string,
  ) {
    super(message);
    this.name = 'DeskAttributeRejectedError';
  }
}

/**
 * `impact` / `urgency` (DeskMatrixInput): with the priority matrix on they set
 * the priority when either changes; a `priority` sent with them wins.
 */
export interface UpdateDeskConversationAttributesInput extends DeskMatrixInput {
  generateId: IdGenerator;
  conversationId: string;
  authorType: DeskAuthorType;
  authorId?: string | null;
  /** undefined leaves a field alone; null clears it. */
  ticketTypeId?: string | null;
  priority?: DeskPriority | null;
  /** The full tag list (replaces the current one). */
  tags?: string[];
  departmentId?: string | null;
  /** Slug → value for the type's fields; null or '' clears one. */
  customFields?: CustomFieldMap;
  /** Extra keys for the `attributes_changed` event (a routing rule's id). */
  metadata?: Record<string, unknown>;
}

export interface DeskConversationAttributesResult {
  conversation: DeskConversation;
  /** The `attributes_changed` event, or null when nothing changed. */
  message: DeskMessage | null;
  customFields: CustomFieldMap;
  /** See AppendDeskMessageResult.slaCheckAt; null when nothing changed. */
  slaCheckAt: Date | null;
}

/** Trim, collapse spaces, drop empties and case-insensitive duplicates. */
export function normalizeDeskTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const tag = raw.replaceAll(/\s+/g, ' ').trim().slice(0, DESK_MAX_TAG_LENGTH);
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
  }
  return out.slice(0, DESK_MAX_TAGS);
}

function sameTags(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((tag, i) => tag === b[i]);
}

function isEmptyValue(value: unknown): boolean {
  return value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0);
}

function sameFieldValue(def: CustomFieldDefinitionRow, a: unknown, b: unknown): boolean {
  if (isEmptyValue(a) || isEmptyValue(b)) return isEmptyValue(a) && isEmptyValue(b);
  if (def.fieldType === 'date') return new Date(a as string).getTime() === new Date(b as string).getTime();
  return JSON.stringify(a) === JSON.stringify(b);
}

/** The custom field definitions that apply to a conversation of this type. */
export function getDeskConversationFieldDefinitions(
  db: AnyDb,
  ticketTypeId: string | null | undefined,
): Promise<CustomFieldDefinitionRow[]> {
  return getDefinitionsForTicket(db, ticketTypeId);
}

/** The conversation's custom field values (slug → value) for its current type. */
export async function getDeskConversationCustomFields(
  db: AnyDb,
  conversation: Pick<DeskConversation, 'id' | 'ticketTypeId'>,
): Promise<CustomFieldMap> {
  const definitions = await getDeskConversationFieldDefinitions(db, conversation.ticketTypeId);
  if (definitions.length === 0) return {};
  return getValuesForEntity(db, DESK_CONVERSATION_FIELD_ENTITY, conversation.id, definitions);
}

async function namesById(
  db: AnyDb,
  table: typeof schema.helpdeskTicketTypes | typeof schema.helpdeskDepartments,
  ids: Array<string | null>,
): Promise<Map<string, { name: string; usable: boolean }>> {
  const wanted = ids.filter((id): id is string => Boolean(id));
  if (wanted.length === 0) return new Map();
  const rows = await db
    .select({ id: table.id, name: table.name, isActive: table.isActive, deletedAt: table.deletedAt })
    .from(table)
    .where(inArray(table.id, wanted));
  return new Map(rows.map((r) => [r.id, { name: r.name, usable: r.isActive !== false && !r.deletedAt }]));
}

/**
 * A type or team change: the new id must name a usable row; the change is
 * recorded with both names. Null when the id doesn't change.
 */
async function referenceChange(
  db: AnyDb,
  ref: {
    table: typeof schema.helpdeskTicketTypes | typeof schema.helpdeskDepartments;
    input: 'ticketTypeId' | 'departmentId';
    field: 'ticketType' | 'team';
    noun: string;
  },
  from: string | null,
  to: string | null | undefined,
): Promise<DeskAttributeChange | null> {
  if (to === undefined || to === from) return null;
  const names = await namesById(db, ref.table, [from, to]);
  if (to && !names.get(to)?.usable) {
    throw new DeskAttributeRejectedError(ref.input, `${ref.noun} '${to}' does not exist or is inactive`);
  }
  const nameOf = (id: string | null) => (id ? names.get(id)?.name ?? null : null);
  return { field: ref.field, from: nameOf(from), to: nameOf(to) };
}

const TICKET_TYPE_REF = { table: schema.helpdeskTicketTypes, input: 'ticketTypeId', field: 'ticketType', noun: 'Ticket type' } as const;
const TEAM_REF = { table: schema.helpdeskDepartments, input: 'departmentId', field: 'team', noun: 'Team' } as const;

/** Type, team, priority and tag changes: the column patch and the timeline entries. */
async function columnChanges(
  db: AnyDb,
  current: DeskConversation,
  input: UpdateDeskConversationAttributesInput,
): Promise<{ patch: Partial<DeskConversation>; changes: DeskAttributeChange[] }> {
  const patch: Partial<DeskConversation> = {};
  const changes: DeskAttributeChange[] = [];

  const type = await referenceChange(db, TICKET_TYPE_REF, current.ticketTypeId, input.ticketTypeId);
  if (type) {
    patch.ticketTypeId = input.ticketTypeId;
    changes.push(type);
  }
  const team = await referenceChange(db, TEAM_REF, current.departmentId, input.departmentId);
  if (team) {
    patch.departmentId = input.departmentId;
    changes.push(team);
  }
  // Impact and urgency, and the priority the matrix derives from them.
  const matrix = await deskMatrixChanges(db, current, input);
  Object.assign(patch, matrix.patch);
  changes.push(...matrix.changes);
  const priority = input.priority === undefined ? matrix.priority : input.priority;
  if (priority !== undefined && priority !== current.priority) {
    patch.priority = priority;
    changes.push({ field: 'priority', from: current.priority, to: priority });
  }
  const tags = input.tags === undefined ? null : normalizeDeskTags(input.tags);
  if (tags && !sameTags(current.tags ?? [], tags)) {
    patch.tags = tags;
    changes.push({ field: 'tags', from: current.tags ?? [], to: tags });
  }
  return { patch, changes };
}

function readDeskCustomFields(
  db: AnyDb,
  conversationId: string,
  definitions: CustomFieldDefinitionRow[],
): Promise<CustomFieldMap> {
  if (definitions.length === 0) return Promise.resolve({});
  return getValuesForEntity(db, DESK_CONVERSATION_FIELD_ENTITY, conversationId, definitions);
}

/** Write the custom field values; a value the store refuses is a 400, like the checks before it. */
async function writeDeskCustomFields(
  db: AnyDb,
  generateId: IdGenerator,
  conversationId: string,
  definitions: CustomFieldDefinitionRow[],
  writes: CustomFieldMap,
): Promise<void> {
  if (Object.keys(writes).length === 0) return;
  try {
    await setValues(db, DESK_CONVERSATION_FIELD_ENTITY, conversationId, writes, {
      generateId,
      definitions,
      enforceRequired: false,
    });
  } catch (err) {
    if (err instanceof CustomFieldValidationError) throw new DeskAttributeRejectedError('customFields', err.message);
    throw err;
  }
}

/**
 * Validate the custom field values against the type's definitions and work
 * out which ones change. Nothing is written yet.
 */
async function customFieldChanges(
  db: AnyDb,
  conversationId: string,
  definitions: CustomFieldDefinitionRow[],
  values: CustomFieldMap | undefined,
): Promise<{ changes: DeskAttributeChange[]; writes: CustomFieldMap }> {
  const changes: DeskAttributeChange[] = [];
  const writes: CustomFieldMap = {};
  if (!values || Object.keys(values).length === 0) return { changes, writes };

  const bySlug = new Map(definitions.map((d) => [d.slug, d]));
  const unknown = Object.keys(values).filter((slug) => !bySlug.has(slug));
  if (unknown.length > 0) {
    throw new DeskAttributeRejectedError('customFields', `Unknown field for this ticket type: ${unknown.join(', ')}`);
  }

  const stored = await getValuesForEntity(db, DESK_CONVERSATION_FIELD_ENTITY, conversationId, definitions);
  for (const [slug, raw] of Object.entries(values)) {
    const def = bySlug.get(slug);
    if (!def) continue;
    // Required is enforced by whoever closes or submits, not on every edit:
    // an agent may clear a field on the way to the right value.
    const result: CustomFieldValidationResult = isEmptyValue(raw)
      ? { ok: true, value: null }
      : validateCustomFieldValue(def as CustomFieldDefinitionLike, raw);
    if (!result.ok) {
      throw new DeskAttributeRejectedError('customFields', result.error ?? `Invalid value for '${slug}'`);
    }
    const next = result.value ?? null;
    const prev = stored[slug] ?? null;
    if (sameFieldValue(def, prev, next)) continue;
    writes[slug] = next;
    changes.push({ field: 'customField', key: slug, label: def.name, from: prev, to: next });
  }
  return { changes, writes };
}

/**
 * Set a conversation's ticket fields. Checks the type and team exist and are
 * active, validates custom field values against the (new) type, writes only
 * what changed, and appends one internal `attributes_changed` event listing
 * the changes. A call that changes nothing writes nothing.
 */
export async function updateDeskConversationAttributes(
  db: AnyDb,
  input: UpdateDeskConversationAttributesInput,
): Promise<DeskConversationAttributesResult> {
  const [current] = await db
    .select()
    .from(conversations)
    .where(eq(conversations.id, input.conversationId))
    .limit(1);
  if (!current) throw new DeskConversationNotFoundError(input.conversationId);

  const { patch, changes } = await columnChanges(db, current, input);

  const ticketTypeId = patch.ticketTypeId === undefined ? current.ticketTypeId : patch.ticketTypeId;
  const definitions = await getDeskConversationFieldDefinitions(db, ticketTypeId);
  const fields = await customFieldChanges(db, current.id, definitions, input.customFields);
  changes.push(...fields.changes);

  if (changes.length === 0) {
    const customFields = await readDeskCustomFields(db, current.id, definitions);
    return { conversation: current, message: null, customFields, slaCheckAt: null };
  }

  await writeDeskCustomFields(db, input.generateId, current.id, definitions, fields.writes);
  if (Object.keys(patch).length > 0) {
    await db
      .update(conversations)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(conversations.id, current.id));
  }

  const { conversation, message, slaCheckAt } = await appendDeskMessage(db, {
    generateId: input.generateId,
    conversationId: current.id,
    kind: 'event',
    authorType: input.authorType,
    authorId: input.authorId ?? null,
    metadata: { ...input.metadata, eventType: 'attributes_changed', changes },
  });
  const customFields = await readDeskCustomFields(db, current.id, definitions);
  return { conversation, message, customFields, slaCheckAt };
}

export async function findOpenConversationForVisitor(
  db: AnyDb,
  visitorId: string,
): Promise<DeskConversation | null> {
  const [row] = await db
    .select()
    .from(conversations)
    .where(and(eq(conversations.visitorId, visitorId), eq(conversations.state, 'open')))
    .orderBy(desc(conversations.lastMessageAt))
    .limit(1);
  return row ?? null;
}

/** A visitor's conversations, most recent activity first (messenger history). */
export function listDeskConversationsForVisitor(
  db: AnyDb,
  visitorId: string,
  limit = 25,
): Promise<DeskConversation[]> {
  return Promise.resolve(
    db
      .select()
      .from(conversations)
      .where(eq(conversations.visitorId, visitorId))
      .orderBy(sql`COALESCE(${conversations.lastMessageAt}, ${conversations.createdAt}) DESC`)
      .limit(Math.min(limit, 100))
  );
}

/**
 * Copy contact details a visitor supplied mid-conversation onto their
 * conversations that don't have them yet, so the inbox stops showing
 * "Visitor" once they leave an email. Never overwrites existing values.
 */
export async function attachDeskVisitorContact(
  db: AnyDb,
  visitorId: string,
  contact: { name?: string | null; email?: string | null },
): Promise<DeskConversation[]> {
  const updated: DeskConversation[] = [];
  const email = contact.email?.trim().toLowerCase() || null;
  const name = contact.name?.trim() || null;
  if (!email && !name) return updated;

  const rows = await db
    .select()
    .from(conversations)
    .where(eq(conversations.visitorId, visitorId));

  // One visitor's conversations, each patched on its own row: independent writes.
  const results = await Promise.all(
    rows.map(async (row) => {
      const patch: Partial<DeskConversation> = {};
      if (email && !row.email) patch.email = email;
      if (name && !row.name) patch.name = name;
      if (Object.keys(patch).length === 0) return undefined;
      const [next] = await db
        .update(conversations)
        .set({ ...patch, updatedAt: new Date() })
        .where(eq(conversations.id, row.id))
        .returning();
      return next;
    }),
  );
  for (const next of results) {
    if (next) updated.push(next);
  }
  return updated;
}

export interface ListDeskConversationsQuery {
  state?: DeskConversationState;
  assigneeId?: string;
  unassigned?: boolean;
  channel?: DeskChannel;
  visitorId?: string;
  /** Exact (case-insensitive) customer email, for "other conversations". */
  email?: string;
  /** The caller's own key (`ingestDeskApi`): at most one conversation. */
  externalId?: string;
  /** Free text over customer, subject, number and message text. */
  q?: string;
  /** A priority, or `none` for conversations without one. */
  priority?: DeskPriority | 'none';
  ticketTypeId?: string;
  departmentId?: string;
  /** Conversations carrying this tag (exact match). */
  tag?: string;
  sort?: 'newest' | 'oldest' | 'waiting_longest' | 'sla_due';
  cursor?: string;
  limit?: number;
}

/** `%term%` for ILIKE, with the user's own `%`, `_` and `\` taken literally. */
export function likePattern(term: string): string {
  const escaped = term.replaceAll(/[\\%_]/g, String.raw`\$&`);
  return `%${escaped}%`;
}

/**
 * Inbox search: customer name / email, subject, last preview, the
 * conversation number ("#42" or "42") and the text of any message or note.
 */
function searchCondition(q: string | undefined): SQL | undefined {
  const term = q?.trim();
  if (!term) return undefined;
  const pattern = likePattern(term);
  const parts: SQL[] = [
    sql`${conversations.name} ILIKE ${pattern}`,
    sql`${conversations.email} ILIKE ${pattern}`,
    sql`${conversations.title} ILIKE ${pattern}`,
    sql`${conversations.lastMessagePreview} ILIKE ${pattern}`,
    sql`EXISTS (SELECT 1 FROM ${messages} WHERE ${messages.conversationId} = ${conversations.id} AND ${messages.kind} <> 'event' AND ${messages.body} ILIKE ${pattern})`,
  ];
  const number = /^#?(\d{1,9})$/.exec(term);
  if (number) parts.push(eq(conversations.conversationNumber, Number(number[1])));
  return or(...parts);
}

function conversationOrderBy(sort: ListDeskConversationsQuery['sort']) {
  if (sort === 'oldest') return [conversations.createdAt, conversations.id];
  if (sort === 'waiting_longest') return [sql`${conversations.waitingSince} ASC NULLS LAST`, conversations.id];
  if (sort === 'sla_due') return [sql`${conversations.slaDueAt} ASC NULLS LAST`, conversations.id];
  return [
    sql`COALESCE(${conversations.lastMessageAt}, ${conversations.createdAt}) DESC`,
    desc(conversations.id),
  ];
}

/** State, owner, channel and customer filters. */
function stateFilters(query: ListDeskConversationsQuery): SQL[] {
  const filters: SQL[] = [];
  if (query.state) filters.push(eq(conversations.state, query.state));
  if (query.assigneeId) filters.push(eq(conversations.assigneeId, query.assigneeId));
  if (query.unassigned) filters.push(isNull(conversations.assigneeId));
  if (query.channel) filters.push(eq(conversations.channel, query.channel));
  if (query.visitorId) filters.push(eq(conversations.visitorId, query.visitorId));
  if (query.email) filters.push(sql`lower(${conversations.email}) = ${query.email.trim().toLowerCase()}`);
  if (query.externalId) filters.push(eq(conversations.externalId, query.externalId.trim()));
  return filters;
}

/** Priority, type, team and tag filters. */
function ticketFieldFilters(query: ListDeskConversationsQuery): SQL[] {
  const filters: SQL[] = [];
  if (query.priority === 'none') filters.push(isNull(conversations.priority));
  else if (query.priority) filters.push(eq(conversations.priority, query.priority));
  if (query.ticketTypeId) filters.push(eq(conversations.ticketTypeId, query.ticketTypeId));
  if (query.departmentId) filters.push(eq(conversations.departmentId, query.departmentId));
  if (query.tag) filters.push(sql`${conversations.tags} @> ${JSON.stringify([query.tag])}::jsonb`);
  return filters;
}

export async function listDeskConversations(
  db: AnyDb,
  query: ListDeskConversationsQuery,
): Promise<{ data: DeskConversation[]; totalCount: number; hasMore: boolean; cursor: string | null }> {
  const limit = Math.min(query.limit ?? 30, 100);
  const filters = [...stateFilters(query), ...ticketFieldFilters(query)];
  const search = searchCondition(query.q);
  if (search) filters.push(search);

  const where = filters.length > 0 ? and(...filters) : undefined;

  const orderBy = conversationOrderBy(query.sort);

  const offset = query.cursor ? Number.parseInt(query.cursor, 10) || 0 : 0;

  const [counted] = await db
    .select({ count: sql<number>`count(*)` })
    .from(conversations)
    .where(where);

  const totalCount = Number(counted?.count ?? 0);

  const data = await db
    .select()
    .from(conversations)
    .where(where)
    .orderBy(...orderBy)
    .limit(limit + 1)
    .offset(offset);

  const hasMore = data.length > limit;
  const page = hasMore ? data.slice(0, limit) : data;

  return {
    data: page,
    totalCount,
    hasMore,
    cursor: hasMore ? String(offset + limit) : null,
  };
}

export async function getDeskConversation(
  db: AnyDb,
  id: string,
  opts: { includeMessages?: boolean } = {},
): Promise<{ conversation: DeskConversation; messages: DeskMessage[] } | null> {
  const [conversation] = await db
    .select()
    .from(conversations)
    .where(eq(conversations.id, id))
    .limit(1);

  if (!conversation) return null;

  if (!opts.includeMessages) {
    return { conversation, messages: [] };
  }

  const rows = await db
    .select()
    .from(messages)
    .where(eq(messages.conversationId, id))
    .orderBy(messages.createdAt);

  return { conversation, messages: rows };
}

/**
 * One page of a conversation's timeline, oldest first. The cursor is an
 * offset, as for conversations: messages are only ever appended, so a page
 * already read never shifts. An `externalId` alert stacks every repeat on one
 * conversation, so the timeline can be long.
 */
export async function listDeskMessages(
  db: AnyDb,
  conversationId: string,
  query: { cursor?: string; limit?: number } = {},
): Promise<{ data: DeskMessage[]; hasMore: boolean; cursor: string | null }> {
  const limit = Math.min(Math.max(query.limit ?? 100, 1), 200);
  const offset = query.cursor ? Math.max(Number.parseInt(query.cursor, 10) || 0, 0) : 0;
  const rows = await db
    .select()
    .from(messages)
    .where(eq(messages.conversationId, conversationId))
    .orderBy(messages.createdAt, messages.id)
    .limit(limit + 1)
    .offset(offset);
  const hasMore = rows.length > limit;
  return {
    data: hasMore ? rows.slice(0, limit) : rows,
    hasMore,
    cursor: hasMore ? String(offset + limit) : null,
  };
}

/** Strip RFC 5322 angle brackets so In-Reply-To / References match stored ids. */
export function normalizeRfcMessageId(id: string | null | undefined): string | null {
  if (!id) return null;
  const trimmed = id.trim().replace(/^<|>$/g, '').trim();
  return trimmed || null;
}

/** Reply and forward prefixes mail clients put before a subject (en, nl, de, nordic). */
const SUBJECT_PREFIX = /^(?:re|fwd|fw|aw|antw|wg|sv|vs|doorst)\s?:/i;

/** The subject without its reply/forward prefixes ("Re: Fwd: AW: x" → "x"). */
export function normalizeEmailSubject(subject: string | null | undefined): string {
  if (!subject) return '';
  // A loop rather than one repeated-group regex, which backtracks.
  let rest = subject.trim();
  let match = SUBJECT_PREFIX.exec(rest);
  while (match) {
    rest = rest.slice(match[0].length).trim();
    match = SUBJECT_PREFIX.exec(rest);
  }
  return rest;
}

export async function findDeskVisitorByEmail(
  db: AnyDb,
  email: string,
): Promise<DeskVisitor | null> {
  const [row] = await db
    .select()
    .from(visitors)
    .where(eq(visitors.email, email.toLowerCase()))
    .limit(1);
  return row ?? null;
}

export async function findDeskVisitorByPhone(
  db: AnyDb,
  phone: string,
): Promise<DeskVisitor | null> {
  const [row] = await db
    .select()
    .from(visitors)
    .where(eq(visitors.phone, phone))
    .limit(1);
  return row ?? null;
}

export async function findOpenPhoneConversationByPhone(
  db: AnyDb,
  phone: string,
): Promise<DeskConversation | null> {
  const visitor = await findDeskVisitorByPhone(db, phone);
  if (!visitor) return null;
  const [row] = await db
    .select()
    .from(conversations)
    .where(
      and(
        eq(conversations.visitorId, visitor.id),
        eq(conversations.channel, 'phone'),
        eq(conversations.state, 'open'),
      ),
    )
    .orderBy(desc(conversations.lastMessageAt))
    .limit(1);
  return row ?? null;
}

export interface IngestDeskPhoneInput {
  generateId: IdGenerator;
  fromNumber: string;
  toNumber: string;
  /** voip_calls.id */
  callId: string;
  callControlId?: string | null;
  body?: string;
  name?: string | null;
  contactId?: string | null;
  title?: string | null;
}

export async function ingestDeskPhone(
  db: AnyDb,
  input: IngestDeskPhoneInput,
): Promise<AppendDeskMessageResult & { created: boolean }> {
  const fromNumber = input.fromNumber.trim();
  const displayName = input.name?.trim() || fromNumber;
  const title = input.title?.trim() || `Call from ${displayName}`;
  const body =
    input.body ??
    `Inbound call from ${displayName} to ${input.toNumber}`;

  let conversation = await findOpenPhoneConversationByPhone(db, fromNumber);

  let visitor = await findDeskVisitorByPhone(db, fromNumber);
  visitor = await upsertDeskVisitor(db, {
    id: visitor?.id ?? input.generateId('dvis'),
    name: input.name?.trim() || visitor?.name || fromNumber,
    phone: fromNumber,
  });

  const phoneMeta: DeskMessageMetadata = {
    callId: input.callId,
    callControlId: input.callControlId ?? undefined,
    fromNumber,
    toNumber: input.toNumber,
    event: 'call_started',
  };

  if (conversation) {
    const result = await appendDeskMessage(db, {
      generateId: input.generateId,
      conversationId: conversation.id,
      kind: 'message',
      authorType: 'visitor',
      authorId: visitor.id,
      body,
      metadata: phoneMeta,
    });
    return { ...result, created: false };
  }

  const result = await createDeskConversation(db, {
    generateId: input.generateId,
    channel: 'phone',
    visitorId: visitor.id,
    name: displayName,
    contactId: input.contactId ?? null,
    title,
    body,
    authorType: 'visitor',
    authorId: visitor.id,
    metadata: phoneMeta,
  });
  return { ...result, created: true };
}

export async function findDeskConversationByRfcMessageIds(
  db: AnyDb,
  ids: Array<string | null | undefined>,
): Promise<DeskConversation | null> {
  const normalized = ids
    .map((id) => normalizeRfcMessageId(id))
    .filter((id): id is string => Boolean(id));

  for (const id of normalized) {
    const [row] = await db
      .select({ conversationId: messages.conversationId })
      .from(messages)
      .where(
        sql`(${messages.metadata}->>'emailMessageId' = ${id} OR ${messages.metadata}->>'emailThreadMessageId' = ${id})`,
      )
      .limit(1);
    if (!row) continue;
    const [conversation] = await db
      .select()
      .from(conversations)
      .where(eq(conversations.id, row.conversationId))
      .limit(1);
    if (conversation) return conversation;
  }
  return null;
}

export async function findRecentEmailConversation(
  db: AnyDb,
  email: string,
  title: string,
): Promise<DeskConversation | null> {
  if (!title) return null;
  const [row] = await db
    .select()
    .from(conversations)
    .where(
      and(
        eq(conversations.channel, 'email'),
        eq(conversations.email, email.toLowerCase()),
        eq(conversations.title, title),
        sql`${conversations.lastMessageAt} > NOW() - INTERVAL '30 days'`,
      ),
    )
    .orderBy(desc(conversations.lastMessageAt))
    .limit(1);
  return row ?? null;
}

/**
 * The conversation an inbound email belongs to: the one its In-Reply-To /
 * References point at, else a recent one from the same sender with the same
 * subject (a client that dropped the headers). Never by sender alone: a new
 * subject from the same customer is a new conversation.
 */
export async function findDeskEmailConversation(
  db: AnyDb,
  email: {
    fromEmail: string;
    subject: string | null | undefined;
    inReplyTo?: string | null;
    references?: string[];
  },
): Promise<DeskConversation | null> {
  const title = normalizeEmailSubject(email.subject);
  return (
    (await findDeskConversationByRfcMessageIds(db, [email.inReplyTo, ...(email.references ?? [])])) ??
    (await findRecentEmailConversation(db, email.fromEmail, title))
  );
}

export interface DeskEmailReplyContext {
  helpdeskAddress: string | null;
  lastEmailMessageId: string | null;
  references: string[];
  subject: string | null;
  customerEmail: string | null;
}

export async function getDeskEmailReplyContext(
  db: AnyDb,
  conversationId: string,
): Promise<DeskEmailReplyContext | null> {
  const result = await getDeskConversation(db, conversationId, { includeMessages: true });
  if (!result) return null;

  const references: string[] = [];
  let helpdeskAddress: string | null = null;
  let lastEmailMessageId: string | null = null;

  for (const message of result.messages) {
    const meta = (message.metadata ?? {}) as DeskMessageMetadata;
    if (typeof meta.helpdeskAddress === 'string' && meta.helpdeskAddress) {
      helpdeskAddress = meta.helpdeskAddress;
    }
    if (typeof meta.emailMessageId === 'string' && meta.emailMessageId) {
      lastEmailMessageId = meta.emailMessageId;
      references.push(meta.emailMessageId);
    }
  }

  return {
    helpdeskAddress,
    lastEmailMessageId,
    references: references.slice(-20),
    subject: result.conversation.title,
    customerEmail: result.conversation.email,
  };
}

/** Stamp the RFC Message-ID after an outbound send so later replies can thread. */
export async function stampDeskMessageEmailId(
  db: AnyDb,
  messageId: string,
  emailMessageId: string,
): Promise<void> {
  const rfcId = normalizeRfcMessageId(emailMessageId) ?? emailMessageId;
  const [message] = await db.select().from(messages).where(eq(messages.id, messageId)).limit(1);
  if (!message) return;
  const metadata: DeskMessageMetadata = {
    ...message.metadata,
    emailMessageId: rfcId,
  };
  await db.update(messages).set({ metadata }).where(eq(messages.id, messageId));
}

export interface IngestDeskEmailInput {
  generateId: IdGenerator;
  fromName?: string | null;
  fromEmail: string;
  toAddress: string;
  subject: string;
  body: string;
  /** Files from the email, already stored where the inbox can open them. */
  attachments?: DeskMessageAttachment[];
  rfcMessageId: string;
  inReplyTo?: string | null;
  references?: string[];
  toEmails?: string[];
  ccEmails?: string[];
}

export async function ingestDeskEmail(
  db: AnyDb,
  input: IngestDeskEmailInput,
): Promise<AppendDeskMessageResult & { created: boolean }> {
  const fromEmail = input.fromEmail.toLowerCase();
  const rfcMessageId = normalizeRfcMessageId(input.rfcMessageId) ?? input.rfcMessageId;
  const title = normalizeEmailSubject(input.subject) || input.subject || previewOf(input.body) || fromEmail;

  const conversation = await findDeskEmailConversation(db, {
    fromEmail,
    subject: input.subject,
    inReplyTo: input.inReplyTo,
    references: input.references,
  });

  let visitor = await findDeskVisitorByEmail(db, fromEmail);
  visitor = await upsertDeskVisitor(db, {
    id: visitor?.id ?? input.generateId('dvis'),
    name: input.fromName ?? visitor?.name ?? fromEmail,
    email: fromEmail,
  });

  const emailMeta: DeskMessageMetadata = {
    emailMessageId: rfcMessageId,
    emailThreadMessageId: rfcMessageId,
    helpdeskAddress: input.toAddress,
    emailFrom: fromEmail,
    emailTo: input.toEmails ?? [input.toAddress],
    emailCc: input.ccEmails ?? [],
    emailSubject: input.subject,
  };

  if (conversation) {
    const result = await appendDeskMessage(db, {
      generateId: input.generateId,
      conversationId: conversation.id,
      kind: 'message',
      authorType: 'visitor',
      authorId: visitor.id,
      body: input.body,
      attachments: input.attachments,
      metadata: {
        ...emailMeta,
        emailThreadMessageId: undefined,
      },
    });
    return { ...result, created: false };
  }

  const result = await createDeskConversation(db, {
    generateId: input.generateId,
    channel: 'email',
    visitorId: visitor.id,
    name: input.fromName ?? fromEmail,
    email: fromEmail,
    title,
    body: input.body,
    attachments: input.attachments,
    authorType: 'visitor',
    authorId: visitor.id,
    metadata: emailMeta,
  });
  return { ...result, created: true };
}

// ---------------------------------------------------------------------------
// API channel: the public API, MCP, WeldAgent tools and workflows
// ---------------------------------------------------------------------------

/** What opened or added to an API conversation; kept on each message as `metadata.via`. */
export type DeskApiSource = 'api' | 'mcp' | 'agent' | 'workflow';

export async function findDeskConversationByExternalId(
  db: AnyDb,
  externalId: string,
): Promise<DeskConversation | null> {
  const [row] = await db
    .select()
    .from(conversations)
    .where(eq(conversations.externalId, externalId))
    .limit(1);
  return row ?? null;
}

export interface IngestDeskApiInput {
  generateId: IdGenerator;
  via: DeskApiSource;
  /**
   * The caller's own key for what this is about (an alert id, an order
   * number). A second delivery with the same key lands on the same
   * conversation, reopening it if the team had closed it.
   */
  externalId?: string | null;
  title?: string | null;
  body: string;
  /** The customer, or the system the message comes from ("Datadog"). */
  name?: string | null;
  email?: string | null;
  contactId?: string | null;
  /** Files the first message carries (WeldForms uploads), already stored where the inbox can open them. */
  attachments?: DeskMessageAttachment[];
  metadata?: DeskMessageMetadata;
}

export interface IngestDeskApiResult {
  conversation: DeskConversation;
  message: DeskMessage;
  created: boolean;
  /** The conversation before this message landed; null when it is new. */
  prior: Pick<DeskConversation, 'state' | 'waitingSince' | 'assigneeId'> | null;
}

/**
 * Put a message from outside the inbox (an integration, an alert, the AI) in
 * front of the team as a customer message on an `api` conversation: a new one,
 * or the one that already carries `externalId`. With an email the sender is
 * the same desk visitor their emails come from, so the inbox shows their other
 * conversations.
 */
export async function ingestDeskApi(db: AnyDb, input: IngestDeskApiInput): Promise<IngestDeskApiResult> {
  const externalId = input.externalId?.trim() || null;
  const email = input.email?.trim().toLowerCase() || null;
  const name = input.name?.trim() || null;
  const metadata: DeskMessageMetadata = { ...input.metadata, via: input.via };

  let visitorId: string | null = null;
  if (email) {
    const known = await findDeskVisitorByEmail(db, email);
    const visitor = await upsertDeskVisitor(db, {
      id: known?.id ?? input.generateId('dvis'),
      name: name ?? known?.name ?? email,
      email,
    });
    visitorId = visitor.id;
  }

  const addTo = async (conversation: DeskConversation): Promise<IngestDeskApiResult> => {
    const result = await appendDeskMessage(db, {
      generateId: input.generateId,
      conversationId: conversation.id,
      kind: 'message',
      authorType: 'visitor',
      authorId: visitorId,
      body: input.body,
      attachments: input.attachments,
      metadata,
    });
    const { state, waitingSince, assigneeId } = conversation;
    return { ...result, created: false, prior: { state, waitingSince, assigneeId } };
  };

  if (externalId) {
    const existing = await findDeskConversationByExternalId(db, externalId);
    if (existing) return addTo(existing);
  }

  try {
    const result = await createDeskConversation(db, {
      generateId: input.generateId,
      channel: 'api',
      visitorId,
      name,
      email,
      contactId: input.contactId ?? null,
      title: input.title?.trim() || null,
      body: input.body,
      attachments: input.attachments,
      authorType: 'visitor',
      authorId: visitorId,
      metadata,
      externalId,
    });
    return { ...result, created: true, prior: null };
  } catch (err) {
    // The same alert delivered twice at once: the other delivery created it.
    if (!(err instanceof DeskExternalIdTakenError)) throw err;
    const existing = await findDeskConversationByExternalId(db, err.externalId);
    if (!existing) throw err;
    return addTo(existing);
  }
}

// ---------------------------------------------------------------------------
// Visitor-facing wire format
//
// The messenger widget and the realtime ConversationRoom (which visitors are
// connected to) only ever see these shapes. Both helpdesk-widget-api and
// app-api build them here so the two writers can't drift apart. Internal
// notes are never converted — callers must filter them out first.
// ---------------------------------------------------------------------------

export interface DeskAuthorInfo {
  name: string;
  avatar: string | null;
}

export interface PublicDeskMessage {
  id: string;
  conversationId: string;
  kind: 'message' | 'event';
  body: string | null;
  authorType: DeskAuthorType;
  authorName: string | null;
  authorAvatar: string | null;
  attachments: DeskMessageAttachment[] | null;
  eventType: string | null;
  clientId: string | null;
  createdAt: string;
}

export interface PublicDeskConversation {
  id: string;
  conversationNumber: number;
  title: string | null;
  state: DeskConversationState;
  createdAt: string;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  /** True when the last public message came from the team (ball in the visitor's court). */
  lastMessageFromTeam: boolean;
  assignee: DeskAuthorInfo | null;
  /** The visitor's CSAT answer (1–5), null until they rate a closed conversation. */
  rating: number | null;
}

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

/** Teammates are shown to visitors by first name only — never by email. */
export function deskAuthorFromMember(member: {
  name: string | null;
  picture: string | null;
}): DeskAuthorInfo {
  const firstName = member.name?.trim().split(/\s+/)[0];
  return { name: firstName || 'Support', avatar: member.picture ?? null };
}

/**
 * Events only the team sees: ticket-field changes, SLA warnings / breaches,
 * escalations, and linked-ticket changes (links, merges, major incidents).
 */
const INTERNAL_DESK_EVENTS = new Set<string>([
  'attributes_changed',
  'sla_warning',
  'sla_breached',
  'escalated',
  'linked',
  'unlinked',
  'merged_into',
  'merged_from',
  'incident_marked',
  'incident_unmarked',
  'problem_linked',
  'problem_unlinked',
  'approval_requested',
  'approval_approved',
  'approval_rejected',
  'fulfilment_started',
  'forwarded',
]);

/** Notes, ticket-field changes and SLA events stay with the team. */
export function isPublicDeskMessage(message: DeskMessage): boolean {
  if (message.kind === 'note') return false;
  return !(message.kind === 'event' && INTERNAL_DESK_EVENTS.has(message.metadata?.eventType ?? ''));
}

export function toPublicDeskMessage(
  message: DeskMessage,
  authors: Map<string, DeskAuthorInfo>,
): PublicDeskMessage {
  const author =
    message.authorType === 'agent' && message.authorId ? authors.get(message.authorId) : undefined;
  const metadata = message.metadata ?? {};
  let authorName: string | null = null;
  if (message.authorType === 'agent') authorName = author?.name ?? 'Support';
  else if (message.authorType === 'bot') authorName = 'Bot';
  return {
    id: message.id,
    conversationId: message.conversationId,
    kind: message.kind === 'event' ? 'event' : 'message',
    body: message.body,
    authorType: message.authorType,
    authorName,
    authorAvatar: author?.avatar ?? null,
    attachments: message.attachments,
    eventType: typeof metadata.eventType === 'string' ? metadata.eventType : null,
    clientId: typeof metadata.clientId === 'string' ? metadata.clientId : null,
    createdAt: toIso(message.createdAt) ?? new Date().toISOString(),
  };
}

export function toPublicDeskConversation(
  conversation: DeskConversation,
  authors: Map<string, DeskAuthorInfo>,
): PublicDeskConversation {
  return {
    id: conversation.id,
    conversationNumber: conversation.conversationNumber,
    title: conversation.title,
    state: conversation.state,
    createdAt: toIso(conversation.createdAt) ?? new Date().toISOString(),
    lastMessageAt: toIso(conversation.lastMessageAt),
    lastMessagePreview: conversation.lastMessagePreview,
    lastMessageFromTeam: conversation.waitingSince === null && conversation.lastMessageAt !== null,
    assignee: conversation.assigneeId ? authors.get(conversation.assigneeId) ?? null : null,
    rating: conversation.rating ?? null,
  };
}
