/**
 * Cross-cutting workspace entity events — notifications, workflows,
 * settings.
 */
export const WORKSPACE_ENTITY_EVENTS = {
  notification: ['created', 'updated', 'deleted'],
  notification_template: ['created', 'updated', 'deleted'],
  digest_settings: ['updated'],
  workflow: ['created', 'updated', 'deleted', 'archived'],
  workflow_execution: ['created', 'updated', 'started', 'completed', 'cancelled'],
  workflow_integration: ['created', 'updated', 'deleted'],
  workflow_schedule: ['created', 'updated', 'deleted'],
  workflow_template: ['created', 'updated', 'deleted'],
  workflow_trigger: ['created', 'updated', 'deleted'],
  workflow_variable: ['created', 'updated', 'deleted'],
  workflow_webhook: ['created', 'updated', 'deleted'],
  workspace_settings: ['updated', 'deleted'],
  /**
   * An owner's export of all the workspace's data (Settings → Data export):
   * asked for, finished or failed, a download link handed out, deleted.
   * The event data holds the export's status and counts, never its contents
   * or the download link.
   */
  workspace_export: ['created', 'completed', 'failed', 'downloaded', 'deleted'],
  /** The workspace brand kit (logos, colours, fonts) decks and documents use as a theme. */
  brand_kit: ['created', 'updated', 'deleted'],
  /**
   * Core legal entities (weldsuite-documentation/plans/legal-entities.md). Registrations count
   * as an `updated` of the entity; so does switching per-entity access on
   * or off. `accounting_entity` stays for WeldBooks' extension.
   */
  legal_entity: ['created', 'updated', 'archived', 'deleted'],
  /** Ids and masked numbers only; reveals are logged in `legal_entity_reveals`, never sent as events. */
  legal_entity_bank_account: ['created', 'updated', 'deleted'],
  /** Who may see a legal entity, and with which role (per-entity access). */
  legal_entity_member: ['created', 'updated', 'deleted'],
  /** A destination the audit log is pushed to (SIEM). Event data never carries the token, only `hasToken`. */
  audit_log_stream: ['created', 'updated', 'deleted'],
  /** A device import into the asset register (Microsoft Intune). Event data never carries the client secret, only `hasSecret`. */
  asset_source: ['created', 'updated', 'deleted'],
  /**
   * AI settings (Settings → AI, EU and self-hosted editions; ADR AI-012). The
   * event data names providers and settings only. Provider keys are never in
   * an event, only the provider and the key hint (last characters).
   */
  ai_settings: ['updated'],
  ai_provider_key: ['set', 'removed'],
  /**
   * The credit wallet's auto top-up (Settings → Billing; ADR BILL-018): on or
   * off, the balance it tops up under and the credits it buys. Never payment
   * details.
   */
  credit_auto_top_up: ['updated'],
  /**
   * A tenant's connection to a third-party app through the connector
   * framework (WeldConnect › Connectors).
   *
   * Named for the capability, not a vendor: swapping the underlying client
   * (WooCommerce today, others later) must not be a breaking change for
   * workflow triggers or agent subscriptions.
   *
   * `connected` / `disconnected` are the lifecycle transitions worth acting on.
   * `sync_started` fires on a manual or initial sync.
   */
  connector_connection: [
    'created',
    'updated',
    'deleted',
    'connected',
    'disconnected',
    'paused',
    'resumed',
    'sync_started',
    'auth_error',
  ],
  /**
   * A customer created at a connector's provider through the public API
   * (Square's customer directory, `POST /v1/square/customers`; ADR INT-015),
   * for instance when a WeldApp links a person to a Square customer. Named
   * for the capability, not the vendor. The event data names the provider,
   * the connection, the provider's customer id and the reference (the
   * WeldSuite person id), never the customer's contact details.
   */
  connector_customer: ['created'],
} as const;
