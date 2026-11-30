/**
 * Response shapes of connect-api's integration routes (outbound external
 * webhooks, CRM/MCP integration connections, store and accounting
 * connectors), matching what the routes answer: rows as Drizzle reads them
 * (ISO timestamps). Used by the conformance harness to check both backends'
 * answers (`packages/core/worker-kit/src/testing/conformance-schemas-connect.ts`).
 */

import { z } from 'zod';

const timestamp = z.string();
const nullableTimestamp = z.string().nullable();

// ── /api/external-webhooks ──────────────────────────────────────────────────

/** An `external_webhooks` row without its secret (`toPublic`). */
export const externalWebhookSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    url: z.string(),
    events: z.array(z.string()),
    headers: z.record(z.string(), z.string()).nullable(),
    status: z.string(),
    consecutiveFailures: z.number().nullable(),
    lastFailedAt: nullableTimestamp,
    lastFailureReason: z.string().nullable(),
    lastDeliveredAt: nullableTimestamp,
    totalDeliveries: z.number().nullable(),
    totalFailures: z.number().nullable(),
    createdBy: z.string(),
    createdAt: timestamp,
    updatedAt: timestamp,
    deletedAt: nullableTimestamp,
  })
  .strict();

/** Create and rotate answer the secret, once. */
export const externalWebhookWithSecretSchema = externalWebhookSchema.extend({ secret: z.string() }).strict();

/** One entry of the event picker. */
export const externalWebhookEventSchema = z
  .object({
    event: z.string(),
    entity: z.string(),
    action: z.string(),
    label: z.string().optional(),
  })
  .strict();

/** A `webhook_deliveries` row. */
export const webhookDeliverySchema = z
  .object({
    id: z.string(),
    webhookId: z.string(),
    eventType: z.string(),
    eventId: z.string(),
    payload: z.record(z.string(), z.unknown()),
    status: z.string(),
    responseStatus: z.number().nullable(),
    responseBody: z.string().nullable(),
    responseTimeMs: z.number().nullable(),
    attemptNumber: z.number(),
    nextRetryAt: nullableTimestamp,
    maxRetries: z.number().nullable(),
    errorMessage: z.string().nullable(),
    createdAt: timestamp,
    deliveredAt: nullableTimestamp,
  })
  .strict();

/** `POST /:id/test`. */
export const webhookTestResultSchema = z
  .object({
    delivered: z.boolean(),
    responseStatus: z.number().nullable(),
    responseBody: z.string().nullable(),
    errorMessage: z.string().nullable(),
  })
  .strict();

// ── /api/integrations ───────────────────────────────────────────────────────

/** An `integration_connections` row, as the object CRUD answers it. */
export const integrationConnectionRowSchema = z
  .object({
    id: z.string(),
    createdAt: timestamp,
    updatedAt: timestamp,
    deletedAt: nullableTimestamp,
    provider: z.string(),
    name: z.string().nullable(),
    status: z.string(),
    direction: z.string(),
    externalAccountId: z.string().nullable(),
    oauthTokens: z.unknown(),
    webhookId: z.string().nullable(),
    webhookSecret: z.string().nullable(),
    settings: z.unknown(),
    syncSettings: z.unknown(),
    fieldMappings: z.unknown(),
    entityConfig: z.unknown(),
    syncCursor: z.unknown(),
    conflictStrategy: z.string(),
    lastSyncAt: nullableTimestamp,
    lastSyncStatus: z.string().nullable(),
    lastError: z.string().nullable(),
    lastErrorAt: nullableTimestamp,
    companiesSynced: z.number(),
    peopleSynced: z.number(),
    tasksSynced: z.number(),
    listsSynced: z.number(),
    leadsSynced: z.number(),
    opportunitiesSynced: z.number(),
    activitiesSynced: z.number(),
    connectedAt: nullableTimestamp,
    connectedBy: z.string().nullable(),
    triggerScheduleId: z.string().nullable(),
  })
  .strict();

/** A connection without its tokens and webhook secret. */
export const integrationConnectionSchema = integrationConnectionRowSchema
  .omit({ oauthTokens: true, webhookSecret: true })
  .strict();

/** A `sync_logs` row. */
export const syncLogSchema = z
  .object({ id: z.string(), connectionId: z.string(), status: z.string(), createdAt: timestamp })
  .passthrough();

export const integrationConnectionDetailSchema = integrationConnectionSchema
  .extend({ recentLogs: z.array(syncLogSchema) })
  .strict();

export const integrationConnectedSchema = z
  .object({
    id: z.string(),
    provider: z.string(),
    name: z.string().optional(),
    status: z.string(),
    connectedAt: timestamp,
  })
  .strict();

export const integrationAuthorizeSchema = z.object({ authorizeUrl: z.string(), state: z.string() }).strict();
export const integrationIdSchema = z.object({ id: z.string() }).strict();
export const integrationUpdatedSchema = z.object({ id: z.string(), updated: z.literal(true) }).strict();
export const integrationMessageSchema = z.object({ message: z.string() }).strict();
export const integrationResolvedSchema = z.object({ resolved: z.literal(true) }).strict();

export const mcpToolsSchema = z
  .object({
    tools: z.array(
      z
        .object({ name: z.string().optional(), description: z.string(), inputSchema: z.record(z.string(), z.unknown()) })
        .strict(),
    ),
    lastDiscoveredAt: timestamp,
  })
  .strict();

export const integrationTestSchema = z
  .object({
    connected: z.boolean(),
    status: z.number().optional(),
    error: z.string().optional(),
    message: z.string().optional(),
  })
  .strict();

/** An `integration_field_mappings` row. */
export const integrationFieldMappingSchema = z
  .object({
    id: z.string(),
    createdAt: timestamp,
    updatedAt: timestamp,
    connectionId: z.string(),
    entityType: z.string(),
    externalFieldPath: z.string(),
    internalFieldPath: z.string(),
    direction: z.string(),
    transformType: z.string(),
    transformConfig: z.record(z.string(), z.unknown()).nullable(),
    isRequired: z.boolean(),
    isDefault: z.boolean(),
    position: z.number(),
  })
  .strict();

/** A provider's default mapping (`FieldMappingDefinition`). */
export const integrationDefaultMappingSchema = z
  .object({
    externalFieldPath: z.string(),
    internalFieldPath: z.string(),
    direction: z.string(),
    transformType: z.string(),
    transformConfig: z.record(z.string(), z.unknown()).optional(),
    isRequired: z.boolean().optional(),
  })
  .strict();

export const integrationMappingsReplacedSchema = z.object({ entityType: z.string(), count: z.number() }).strict();

/** An `integration_sync_conflicts` row. */
export const integrationSyncConflictSchema = z
  .object({
    id: z.string(),
    createdAt: timestamp,
    connectionId: z.string(),
    entityType: z.string(),
    internalEntityId: z.string(),
    externalEntityId: z.string(),
    conflictType: z.string(),
    internalData: z.record(z.string(), z.unknown()),
    externalData: z.record(z.string(), z.unknown()),
    conflictFields: z.array(z.string()).nullable(),
    resolution: z.string(),
    resolvedAt: nullableTimestamp,
    resolvedBy: z.string().nullable(),
  })
  .strict();

/** An `integration_entity_mappings` row. */
export const integrationEntityMappingSchema = z
  .object({
    id: z.string(),
    connectionId: z.string(),
    externalEntityType: z.string(),
    externalEntityId: z.string(),
    internalEntityType: z.string(),
    internalEntityId: z.string(),
  })
  .passthrough();

/** WeldAds' sync result, and a skipped Meta event. */
export const adSyncResultSchema = z
  .object({
    syncedCampaigns: z.number(),
    writtenCampaigns: z.number(),
    pushed: z.number(),
    failed: z.number(),
    pulled: z.number(),
  })
  .strict();

export const adEventResultSchema = z.union([
  adSyncResultSchema,
  z.object({ skipped: z.literal(true), reason: z.string() }).strict(),
]);

// ── /api/connectors ─────────────────────────────────────────────────────────

const connectorSyncSchema = z
  .object({ syncName: z.string(), model: z.string(), internalEntity: z.string(), settingKey: z.string() })
  .strict();

/** `sanitizeConnection(row)`: what the client may see of a connector connection. */
export const connectorConnectionSchema = z
  .object({
    id: z.string(),
    provider: z.string(),
    label: z.string(),
    icon: z.string(),
    category: z.string(),
    displayName: z.string().nullable(),
    status: z.string(),
    externalAccountId: z.string().nullable(),
    entityId: z.string().nullable(),
    enabledSyncs: z.array(z.string()),
    settings: z.record(z.string(), z.unknown()),
    direction: z.string(),
    objectSyncDirections: z.record(z.string(), z.string()),
    authFields: z.array(
      z
        .object({
          key: z.string(),
          label: z.string(),
          type: z.string(),
          placeholder: z.string().optional(),
          required: z.boolean(),
        })
        .strict(),
    ),
    syncs: z.array(connectorSyncSchema),
    lastSyncAt: nullableTimestamp,
    lastSyncStatus: z.string().nullable(),
    lastError: z.string().nullable(),
    lastErrorAt: nullableTimestamp,
    recordsSynced: z.number(),
    connectedAt: nullableTimestamp,
    connectedBy: z.string().nullable(),
    isConnected: z.boolean(),
    webhookCount: z.number(),
  })
  .strict();

export const connectorCatalogEntrySchema = z
  .object({
    provider: z.string(),
    label: z.string(),
    description: z.string(),
    category: z.string(),
    icon: z.string(),
    auth: z.object({ kind: z.string(), fields: z.array(z.record(z.string(), z.unknown())) }).passthrough(),
    syncs: z.array(connectorSyncSchema),
    connections: z.array(connectorConnectionSchema),
    connectionCount: z.number(),
  })
  .strict();

/** A `connector_sync_runs` row. */
export const connectorSyncRunSchema = z
  .object({ id: z.string(), connectionId: z.string(), syncName: z.string(), status: z.string(), createdAt: timestamp })
  .passthrough();

export const connectorRecordSchema = z
  .object({
    id: z.string(),
    externalEntityType: z.string(),
    externalEntityId: z.string(),
    internalEntityType: z.string(),
    internalEntityId: z.string(),
    label: z.string(),
    lastSyncedAt: nullableTimestamp,
  })
  .strict();

export const connectorTestSchema = z.object({ ok: z.literal(true), storeUrl: z.string() }).strict();
export const connectorStatusSchema = z.object({ status: z.string() }).strict();
/** `POST /api/connectors/connections/:id/picqer/push`: the Picqer id, or `{ ok }` for a stock change. */
export const picqerPushResultSchema = z.union([
  z.object({ externalId: z.string() }).strict(),
  z.object({ ok: z.literal(true) }).strict(),
]);

/** `GET /api/connectors/connections/:id/moneybird/options`: what the push settings pick from. */
export const moneybirdPushOptionsSchema = z
  .object({
    ledgerAccounts: z.array(
      z.object({ id: z.string(), name: z.string(), accountType: z.string().nullable(), accountId: z.string().nullable() }).strict(),
    ),
    financialAccounts: z.array(
      z
        .object({
          id: z.string(),
          name: z.string(),
          type: z.string().nullable(),
          identifier: z.string().nullable(),
          currency: z.string().nullable(),
        })
        .strict(),
    ),
    taxRates: z.array(
      z
        .object({
          id: z.string(),
          name: z.string(),
          percentage: z.number().nullable(),
          taxRateType: z.string().nullable(),
          country: z.string().nullable(),
        })
        .strict(),
    ),
    stripeConnections: z.array(
      z.object({ id: z.string(), displayName: z.string().nullable(), externalAccountId: z.string().nullable() }).strict(),
    ),
  })
  .strict();

/** `GET /api/connectors/connections/:id/moneybird/push-status`. */
export const moneybirdPushStatusSchema = z
  .object({
    enabled: z.boolean(),
    pushedInvoices: z.number(),
    pendingInvoices: z.number(),
    failedInvoices: z.number(),
    pushedPayouts: z.number(),
    pendingPayouts: z.number(),
    lastRun: z
      .object({
        status: z.string(),
        startedAt: z.string().nullable(),
        finishedAt: z.string().nullable(),
        error: z.string().nullable(),
        errorSamples: z.array(z.object({ externalId: z.string(), message: z.string() }).strict()).nullable(),
      })
      .strict()
      .nullable(),
  })
  .strict();

/** `POST /api/connectors/connections/:id/sync`: what was started. */
export const connectorSyncTriggeredSchema = z.object({ triggered: z.array(z.string()), full: z.boolean() }).strict();

/** `POST /api/integrations/connections/:id/catch-up`: the watermarks after the catch-up. */
export const connectorCatchUpSchema = z.object({ watermarks: z.record(z.string(), z.string()) }).strict();

/** `POST /api/connectors/connect`: the new connection, and why its webhooks are missing. */
export const connectorConnectedSchema = connectorConnectionSchema.extend({ warning: z.string().nullable() }).strict();

/** `POST /api/connectors/authorize`: where the merchant approves (WooCommerce: on a pending connection). */
export const connectorAuthorizeSchema = z.union([
  z.object({ authorizeUrl: z.string(), connectionId: z.string() }).strict(),
  z.object({ authorizeUrl: z.string() }).strict(),
]);

const administrationSchema = z
  .object({ id: z.string(), name: z.string(), language: z.string().nullable().optional(), currency: z.string().nullable().optional() })
  .strict();

/** `POST /api/connectors/oauth/callback`: the connection, and the administrations to pick from. */
export const connectorOAuthCallbackSchema = z
  .object({
    connection: connectorConnectionSchema,
    administrations: z.array(administrationSchema),
    needsPicker: z.boolean(),
    returnUrl: z.string(),
  })
  .strict();

/** `POST /api/connectors/connections/:id/select-account`. */
export const connectorSelectAccountSchema = z.object({ connection: connectorConnectionSchema }).strict();

/** `DELETE /api/connectors/connections/:id`. */
export const connectorDisconnectedSchema = z.object({ id: z.string(), disconnected: z.literal(true) }).strict();

/** `POST /api/connectors/connections/:id/moneybird/push`: the pass runs in the background. */
export const moneybirdPushStartedSchema = z.object({ started: z.literal(true) }).strict();

/** `POST /api/integrations/moneybird-push`: whether a connection still has work. */
export const moneybirdPushPassSchema = z.object({ remaining: z.boolean() }).strict();
