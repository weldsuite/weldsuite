// @weldsuite/db - Database utilities
//
// No connections: whoever needs a database opens it with its own driver
// (admin console, collab-rooms) and types it with `TenantDb`.

// Any driver's handle on the tenant schema
export { type TenantDb } from './any-db';

// The tenant database URL stored on a master `workspaces` row
export { resolveWorkspaceDatabaseUrl } from './workspace-database-url';

// Mail contact upsert helpers (used by mail-inbound-worker, api-worker,
// core-api, and the trigger.dev backfill job).
export {
  upsertMailContact,
  upsertMailContactsBatch,
  collectMailMessageAddresses,
  generateInitialsAvatarSvg,
  buildContactAvatarPath,
  type MailContactAddress,
  type MailContactUpsertResult,
  type IdGenerator,
} from './mail-contacts';

// Person resolver — canonical "find or create a Person by email" used by all
// workers that need to attach an incoming email to a `people` row.
// Supersedes the per-worker copies that used to live in
// apps/core-api/src/lib/participant-resolver.ts and inside individual handlers.
export {
  findOrCreatePersonByEmail,
  findOrCreatePeopleByEmailBatch,
  type ResolvePersonInput,
  type ResolvedPerson,
} from './person-resolver';

// Custom field VALUES service — typed one-cell-per-value store backing the
// `custom_field_values` table. Shared by app-api, helpdesk-widget-api,
// helpdesk-workflow-worker and external-api (each injects its own generateId).
export {
  getDefinitionsForEntityType,
  getDefinitionsForTicket,
  ensureCustomFieldDefinition,
  getValuesForEntities,
  getValuesForEntity,
  hydrateCustomFields,
  hydrateCustomFieldsOne,
  setValues,
  deleteValuesForEntity,
  syncValuesForEntity,
  assertValidCustomFieldValues,
  CustomFieldValidationError,
  type CustomFieldMap,
  type CustomFieldDefinitionRow,
} from './custom-field-values';

// Ticket-type dynamic-form fields → custom_field_definitions sync (Pile B).
export { syncTicketTypeDefinitions } from './custom-field-ticket-types';

// WeldDesk webchat — single append-message choke point.
export {
  appendDeskMessage,
  createDeskConversation,
  findOpenConversationForVisitor,
  findDeskVisitorByEmail,
  findDeskConversationByRfcMessageIds,
  findDeskEmailConversation,
  findRecentEmailConversation,
  getDeskConversation,
  getDeskEmailReplyContext,
  ingestDeskEmail,
  listDeskConversations,
  listDeskMessages,
  normalizeEmailSubject,
  normalizeRfcMessageId,
  stampDeskMessageEmailId,
  upsertDeskVisitor,
  findDeskVisitorByPhone,
  ingestDeskPhone,
  ingestDeskApi,
  findDeskConversationByExternalId,
  DeskConversationNotFoundError,
  DeskExternalIdTakenError,
  isDeskSchemaMissing,
  type AppendDeskMessageInput,
  type AppendDeskMessageResult,
  type CreateDeskConversationInput,
  type DeskApiSource,
  type DeskEmailReplyContext,
  type IngestDeskApiInput,
  type IngestDeskApiResult,
  type IngestDeskEmailInput,
  type IngestDeskPhoneInput,
  type ListDeskConversationsQuery,
} from './desk';

// Ciphertext columns (TIN, SSN, account numbers, provider credentials) that
// never leave the server: strip them from rows, column lists and payloads.
export {
  SENSITIVE_COLUMNS,
  ALL_SENSITIVE_KEYS,
  sensitiveColumnsOf,
  omitSensitive,
  omitSensitiveRows,
  scrubSensitiveKeys,
  selectableColumns,
  type SensitiveTableName,
  type SensitiveKeysOf,
  type WithoutSensitive,
} from './sensitive-columns';
