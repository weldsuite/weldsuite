/**
 * Platform EntitySyncMap — maps entity topics from @weldsuite/realtime
 * to TanStack Query cache operations.
 *
 * Used by useRealtimeSync() in the root layout to keep query caches
 * in sync when other users mutate data on another browser/device.
 *
 * apps/workers/app-api publishes EVERY entity in the events catalog
 * (packages/core/entity-events/src/events/*) to the workspace Durable Object.
 * A topic with no entry here is received over the WebSocket and silently
 * dropped, so its pages never live-update. This map therefore aims to cover
 * the full catalog surface that has a real platform page/query.
 *
 * Keys are inlined here (rather than imported from the per-module query hook
 * files) so this sync map — which is mounted at app shell startup — doesn't
 * drag the entire hooks/queries/* tree into the main bundle. The shape must
 * stay in lockstep with the canonical key definitions in
 * apps/web/platform/hooks/queries/use-*-queries.ts and
 * apps/web/platform/components/objects/{company,person,task}/use-*-data.ts.
 *
 * Most entries are invalidate-only: invalidating a query key refetches any
 * ACTIVE (mounted) query under that prefix — including open detail pages —
 * which is sufficient for cross-browser sync. The richer updateDetail/remove
 * optimisations are kept only on the hot entities that already had them.
 */

import type { EntitySyncMap, EntitySyncConfig, QueryClientLike } from '@weldsuite/realtime/react';

const projectKeys = {
  all: ['projects'] as const,
  lists: () => [...projectKeys.all, 'list'] as const,
  details: () => [...projectKeys.all, 'detail'] as const,
  detail: (id: string) => [...projectKeys.details(), id] as const,
};

const taskKeys = {
  all: ['task'] as const,
  // Real key is taskKeys.taskDetail(id) = ['task','tasks','detail',id] (it
  // spreads taskKeys.tasks() = ['task','tasks']). The previous ['task','detail',id]
  // form targeted a non-existent cache slot, so updateDetail/remove silently
  // no-op'd on every task update/delete.
  taskDetail: (id: string) => ['task', 'tasks', 'detail', id] as const,
};

const companyKeys = {
  all: ['companies'] as const,
  detail: (id: string) => [...companyKeys.all, 'detail', id] as const,
};

const personKeys = {
  all: ['people'] as const,
  detail: (id: string) => [...personKeys.all, 'detail', id] as const,
};

// WeldFlow RAID log — mirrors raidKeys in hooks/queries/use-project-control-queries.ts.
// Lists, the matrix and every open detail sit under this root.
const raidKeys = { all: ['project-raid'] as const };
// WeldFlow approvals: mirrors flowApprovalKeys in hooks/queries/use-flow-approvals-queries.ts.
const flowApprovalKeys = { all: ['flow-approvals'] as const };

// WeldFlow portfolio — mirrors portfolioKeys in hooks/queries/use-flow-portfolio-queries.ts.
const portfolioKeys = { all: ['flow-portfolio'] as const };

// WeldFlow schedule: mirrors scheduleKeys in hooks/queries/use-project-schedule-queries.ts.
const scheduleKeys = { all: ['project-schedule'] as const };

// WeldFlow governance (decisions, deliverables, scope, benefits) — mirrors governanceKeys in
// hooks/queries/use-project-governance-queries.ts.
const governanceKeys = { all: ['project-governance'] as const };
// WeldFlow reporting — mirrors reportKeys and stakeholderKeys in hooks/queries/use-project-reporting-queries.ts.
const reportKeys = { all: ['project-status-reports'] as const };
const stakeholderKeys = { all: ['project-stakeholders'] as const };

const leadKeys = { all: ['crm', 'leads'] as const };
const opportunityKeys = { all: ['crm', 'opportunities'] as const };
const pipelineKeys = { all: ['crm', 'pipelines'] as const };
const helpdeskKeys = { all: ['helpdesk'] as const };
const notificationKeys = { all: ['notifications'] as const };
const weldmeetKeys = { all: ['weldmeet'] as const };
const calendarKeys = { all: ['calendar'] as const };

// WeldKnow — mirrors knowledgeKeys in hooks/queries/use-knowledge-queries.ts.
// Tree/favorites are invalidate-only (list-shaped); page detail gets
// the richer updateDetail/remove treatment since it's a hot single-record view.
const knowledgeKeys = {
  all: ['knowledge'] as const,
  spaces: () => [...knowledgeKeys.all, 'spaces'] as const,
  tree: () => [...knowledgeKeys.all, 'tree'] as const,
  pages: () => [...knowledgeKeys.all, 'pages'] as const,
  pageDetail: (id: string) => [...knowledgeKeys.pages(), 'detail', id] as const,
  favorites: () => [...knowledgeKeys.all, 'favorites'] as const,
};

// WeldDesk v2 (Intercom-model inbox) — mirrors deskKeys in
// hooks/queries/use-desk-queries.ts. Conversation detail gets the richer
// updateDetail/remove treatment (hot single-record view, open in the
// conversation pane); everything else invalidate-only.
const deskKeys = {
  all: ['desk'] as const,
  conversations: () => [...deskKeys.all, 'conversations'] as const,
  conversationDetail: (id: string) => [...deskKeys.conversations(), 'detail', id] as const,
  teams: () => [...deskKeys.all, 'teams'] as const,
  views: () => [...deskKeys.all, 'views'] as const,
  macros: () => [...deskKeys.all, 'macros'] as const,
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Creates an updateDetail callback for the standard API response shape:
 * `{ success: boolean; data: { ...entity } }`
 *
 * When the incoming payload has a `version` field, we refuse to overwrite a
 * cached row with a newer version — this happens when an event arrives out
 * of order or after the mutation's onSuccess already wrote a newer row.
 */
function detailUpdater(keyFn: (id: string) => readonly unknown[]) {
  return (qc: QueryClientLike, id: string, data: unknown) => {
    qc.setQueryData(keyFn(id), (old: unknown) => {
      if (!old || typeof old !== 'object') return old;
      const entity = data as Record<string, unknown>;
      const incomingVersion = typeof entity.version === 'number' ? entity.version : null;

      const merge = (target: Record<string, unknown>) => {
        if (incomingVersion !== null && typeof target.version === 'number' && target.version >= incomingVersion) {
          return target;
        }
        return { ...target, ...entity };
      };

      if ('data' in old) {
        const oldData = (old as { data: Record<string, unknown> }).data;
        const nextData = merge(oldData);
        if (nextData === oldData) return old;
        return { ...(old as Record<string, unknown>), data: nextData };
      }
      return merge(old as Record<string, unknown>);
    });
  };
}

function detailRemover(keyFn: (id: string) => readonly unknown[]) {
  return (qc: QueryClientLike, id: string) => {
    qc.removeQueries({ queryKey: keyFn(id) as unknown[] });
  };
}

/** Invalidate-only entry. Each argument is a query-key prefix. */
const inv = (...invalidate: readonly (readonly unknown[])[]): EntitySyncConfig => ({ invalidate });

// ---------------------------------------------------------------------------
// Sync Map
// ---------------------------------------------------------------------------

export const platformSyncMap: EntitySyncMap = {
  // =========================================================================
  // WeldFlow — Projects & Tasks
  // =========================================================================
  project: {
    invalidate: [projectKeys.all],
    updateDetail: detailUpdater(projectKeys.detail),
    remove: detailRemover(projectKeys.detail),
  },
  project_member: { invalidate: [projectKeys.all] },
  project_document: { invalidate: [projectKeys.all] },
  project_file: { invalidate: [projectKeys.all] },
  project_goal: { invalidate: [projectKeys.all] },
  project_message: { invalidate: [projectKeys.all] },
  project_whiteboard: { invalidate: [projectKeys.all] },
  // A milestone's name and status show on the RAID items linked to it.
  // Completing one also makes the installments planned at it due.
  project_milestone: inv(projectKeys.all, raidKeys.all, ['accounting', 'time-billing']), // replaces the stale 'milestone' topic
  project_installment: inv(['accounting', 'time-billing']),
  // RAID log (project control): items, the matrix and the links between items,
  // tasks and milestones all live under the RAID query root.
  project_raid_item: inv(raidKeys.all),
  project_control_link: inv(raidKeys.all),
  project_sprint: inv(projectKeys.all),
  project_release: inv(projectKeys.all),
  // Project-scoped tasks publish as `project_task` (not `task`). Invalidate
  // My Tasks (`['task']`) as well as project boards + the object panel so
  // cross-screen sync covers every task surface. The RAID root too: an item's
  // mitigation progress and its linked tasks come from the task's status.
  project_task: inv(projectKeys.all, taskKeys.all, ['app-api', 'task-panel'], raidKeys.all, scheduleKeys.all, governanceKeys.all),
  project_time_entry: inv(projectKeys.all, ['accounting', 'time-billing']),
  project_timesheet: inv(['timesheets'], projectKeys.all),
  project_label: inv(['app-api', 'task-panel', 'labels'], projectKeys.all),
  time_entry: { invalidate: [projectKeys.all, ['accounting', 'time-billing']] },
  // project_pipeline_stage — intentional omit (see intentional-omits.ts).

  task: {
    invalidate: [taskKeys.all],
    updateDetail: detailUpdater(taskKeys.taskDetail),
    remove: detailRemover(taskKeys.taskDetail),
  },
  personal_task: { invalidate: [taskKeys.all] },
  task_comment: inv(['app-api', 'task-panel', 'comments']),
  task_project: inv(['task', 'projects']),
  task_tag: inv(['task', 'tags']),

  // =========================================================================
  // WeldFlow — project control and delivery
  // =========================================================================
  // Every type below invalidates the project root as a placeholder. Each slice
  // repoints its own group to the query keys of its tab when that tab lands,
  // and keeps `projectKeys.all` only where an open project page shows the
  // object. One group per slice, a blank line between groups, so slices merge
  // without touching each other's lines. Finance publishes no events
  // (FLOW-019) and the client portal has no platform page.

  // Approvals and My reviews (`flow_approval`).
  flow_approval: inv(flowApprovalKeys.all, projectKeys.all),

  // Governance: decisions, change requests, deliverables, scope, baselines, benefits.
  project_decision: inv(governanceKeys.all),
  project_change_request: inv(flowApprovalKeys.all, projectKeys.all, governanceKeys.all),
  project_deliverable: inv(governanceKeys.all),
  project_scope: inv(governanceKeys.all),
  project_baseline: inv(flowApprovalKeys.all, projectKeys.all, governanceKeys.all),
  project_benefit: inv(governanceKeys.all),

  // Schedule: dependencies, phases and gates.
  task_dependency: inv(projectKeys.all, scheduleKeys.all),
  project_phase: inv(projectKeys.all, scheduleKeys.all),

  // Reporting: status reports and stakeholders.
  project_status_report: inv(projectKeys.all, reportKeys.all),
  project_stakeholder: inv(stakeholderKeys.all, reportKeys.all),

  // Closing: lessons and templates, and the close checklist (use-project-closing-queries.ts).
  // Sprint retro cards are lessons too (use-flow-agile-queries.ts, under projectKeys.all).
  project_lesson: inv(['project-closing'], projectKeys.all),
  project_template: inv(['project-closing']),

  // Portfolio: capacity, intake and the workspace settings behind them.
  resource_booking: inv(portfolioKeys.all),
  resource_request: inv(portfolioKeys.all),
  project_request: inv(projectKeys.all, portfolioKeys.all),
  flow_member_profile: inv(portfolioKeys.all),
  flow_workspace_settings: inv(portfolioKeys.all),

  // =========================================================================
  // WeldCRM
  // =========================================================================
  // Runtime CRM publishers emit `person` / `company`. Catalog also keeps the
  // legacy `contact` / `customer` topics (agents/analytics); alias them to the
  // same people/companies caches so residual hub events still refresh UI.
  person: {
    invalidate: [personKeys.all],
    updateDetail: detailUpdater(personKeys.detail),
    remove: detailRemover(personKeys.detail),
  },
  contact: {
    invalidate: [personKeys.all],
    updateDetail: detailUpdater(personKeys.detail),
    remove: detailRemover(personKeys.detail),
  },
  company: {
    invalidate: [companyKeys.all],
    updateDetail: detailUpdater(companyKeys.detail),
    remove: detailRemover(companyKeys.detail),
  },
  customer: {
    invalidate: [companyKeys.all],
    updateDetail: detailUpdater(companyKeys.detail),
    remove: detailRemover(companyKeys.detail),
  },
  // Person↔company junction. Publishers emit contact_link created/deleted and
  // also person+company updated; invalidate both identity roots either way.
  contact_link: inv(personKeys.all, companyKeys.all),
  lead: { invalidate: [leadKeys.all] },
  opportunity: { invalidate: [opportunityKeys.all, pipelineKeys.all] },
  activity: inv(['crm', 'activities']),
  // WMS suppliers table publishes entityType `supplier`; CRM "suppliers" UI is
  // an isSupplier filter on people/companies (covered by those topics).
  supplier: inv(['weldstash', 'suppliers']),
  // Primary list pages use ['lists']; customer-detail picker uses ['crm','lists'].
  customer_list: inv(['lists'], ['crm', 'lists']),
  pipeline: inv(['crm', 'pipelines']),
  pipeline_stage: inv(['crm', 'pipeline-stages']),
  // WeldHR reads its employees' fields through its own routes.
  custom_field: inv(['settings', 'custom-fields'], ['settings', 'custom-fields-all'], ['weldhr']),
  object_template: inv(['object-templates']),
  enrich_field: inv(['enrich-fields']),
  sequence: inv(['sequences']),
  call: inv(['crm', 'voip-calls'], ['crm', 'call-intelligence']),
  transcription: inv(
    ['crm', 'voip-calls'],
    ['crm', 'call-recordings'],
    ['crm', 'call-intelligence'],
  ),
  meeting_bot_session: inv(['crm', 'call-intelligence', 'meeting-bot']),
  customer_status: inv(['weldcrm', 'customer-statuses']),
  // WeldCRM's settings: `crmSettingsKeys.all` in use-crm-settings-queries, and the Inbox, which shows the kinds that are on.
  crm_settings: inv(['crm-settings'], ['crm-signals']),
  // The WeldCRM Inbox: `crmSignalKeys.all` in use-crm-signals-queries.
  crm_signal: inv(['crm-signals']),
  // Shared topic name across CRM + WeldFlow analytics — invalidate both roots.
  analytics_report: inv(['crm', 'analytics'], ['projects', 'analytics']),
  analytics_chart: inv(['projects', 'analytics']),

  // =========================================================================
  // WeldBooks — Accounting
  // =========================================================================
  // Prefer targeted prefixes over bare ['accounting'] so WMS-style latency-
  // sensitive screens aren't forced to share an over-broad root.
  // The contact page (edition feature books-contact-page) keeps its figures, timeline and document lists under
  // ['accounting', 'customers', 'detail', <id>], and the unbilled time (books-time-billing) under
  // ['accounting', 'time-billing']: an invoice, a bill or a payment changes both.
  invoice: inv(
    ['accounting', 'invoices'],
    ['accounting', 'payments'],
    ['accounting', 'dashboard'],
    ['accounting', 'reports'],
    ['accounting', 'customers', 'detail'],
    ['accounting', 'time-billing'],
    ['accounting', 'due-dates'],
  ),
  bill: inv(
    ['accounting', 'bills'],
    ['accounting', 'payments'],
    ['accounting', 'dashboard'],
    ['accounting', 'documents'],
    ['accounting', 'customers', 'detail'],
  ),
  payment: inv(
    ['accounting', 'payments'],
    ['accounting', 'invoices'],
    ['accounting', 'bills'],
    ['accounting', 'dashboard'],
    ['accounting', 'customers', 'detail'],
    ['accounting', 'due-dates'],
  ),
  account: inv(['accounting', 'accounts']),
  accounting_contact: inv(['accounting', 'customers']),
  // Booking a document (`accounting_document.booked`) also makes a bill and may pay it from a bank line.
  accounting_document: inv(['accounting', 'documents'], ['accounting', 'bills'], ['accounting', 'bank-transactions'], ['accounting', 'payments']),
  // A question asked, answered or resolved (`books-questions`): the Questions list and the To process counts.
  accounting_question: inv(['accounting', 'questions'], ['accounting', 'todo']),
  accounting_settings: inv(['accounting', 'settings']),
  bank_account: inv(['accounting', 'bank-accounts']),
  bank_transaction: inv(['accounting', 'bank-transactions'], ['accounting', 'customers', 'detail']),
  // Posting a journal entry changes account balances → invalidate both.
  journal_entry: inv(['accounting', 'journal-entries'], ['accounting', 'accounts']),
  reconciliation_rule: inv(['accounting', 'reconciliation-rules']),
  recurring_invoice: inv(['accounting', 'recurring']),
  tax_rate: inv(['accounting', 'tax-rates']),
  vat_return: inv(['accounting', 'vat-returns'], ['accounting', 'due-dates']),
  // KvK annual reports (`annualReportKeys`): the list and the open report.
  annual_report: inv(['accounting', 'annual-reports']),
  accounting_entity: inv(['accounting', 'entities']),
  // Core legal entities (Settings → Legal entities, both entity switchers).
  // Access changes also change which WeldBooks entities a member sees.
  legal_entity: inv(['legal-entities'], ['accounting', 'entities'], ['weldhr']),
  legal_entity_bank_account: inv(['legal-entities'], ['accounting', 'bank-accounts']),
  legal_entity_member: inv(['legal-entities'], ['accounting', 'entities'], ['weldhr']),
  // Settings → Activity → Log streaming (the SIEM destinations).
  audit_log_stream: inv(['audit-log-streams']),
  // Settings → AI (EU and self-hosted editions).
  ai_settings: inv(['ai-settings']),
  ai_provider_key: inv(['ai-settings']),
  // Settings → Billing → Auto top-up (creditsKeys.autoTopUp in use-billing-queries).
  credit_auto_top_up: inv(['credits', 'auto-top-up']),
  // Settings → Apps → WeldDesk → Asset register (device import sources).
  asset_source: inv(['asset-sources']),
  // Phase 3 gaps — API/agent surfaces today; provisional kebab prefixes match
  // accountingKeys style until dedicated list hooks land.
  // WeldStash's purchasing screens (purchasingKeys) and replenishment's incoming
  // stock and plans read purchase orders too.
  purchase_order: inv(['accounting', 'purchase-orders'], ['weldstash', 'purchasing', 'orders'], ['weldstash', 'replenishment']),
  fiscal_period: inv(['accounting', 'fiscal-periods']),
  fx_rate: inv(['accounting', 'fx-rates']),
  // US accounting (weldsuite-documentation/plans/weldbooks-us.md).
  sales_tax_agency: inv(['accounting', 'sales-tax-setup'], ['accounting', 'sales-tax-center']),
  sales_tax_jurisdiction: inv(['accounting', 'sales-tax-setup']),
  sales_tax_zone: inv(['accounting', 'sales-tax-setup']),
  sales_tax_rule: inv(['accounting', 'sales-tax-setup']),
  exemption_certificate: inv(
    ['accounting', 'sales-tax-setup'],
    ['accounting', 'exemption-certificates'],
    ['accounting', 'sales-tax-center'],
  ),
  tax_return: inv(['accounting', 'sales-tax-center'], ['accounting', 'tax-calendar'], ['accounting', 'due-dates']),
  form_1099_filing: inv(['accounting', 'form-1099']),
  w9_request: inv(['accounting', 'form-1099'], ['accounting', 'customers']),
  bank_connection: inv(['accounting', 'bank-feeds'], ['accounting', 'bank-accounts'], ['accounting', 'bank-transactions']),
  bank_deposit: inv(['accounting', 'bank-deposits'], ['accounting', 'payments'], ['accounting', 'bank-transactions']),
  bank_reconciliation: inv(['accounting', 'bank-reconciliations']),
  payment_run: inv(['accounting', 'payment-runs'], ['accounting', 'bills'], ['accounting', 'payments']),
  // SEPA batches (edition feature books-sepa-batches): the bills show "payment pending" with them.
  payment_batch: inv(['accounting', 'payment-batches'], ['accounting', 'bills']),
  // Quotes (edition feature books-quotes): the list, and the invoices made from them.
  quote: inv(['accounting', 'quotes'], ['accounting', 'invoices'], ['accounting', 'customers', 'detail']),
  // The entity's Mollie connection (edition feature books-online-payments).
  payment_connection: inv(['accounting', 'payment-connections'], ['accounting', 'bank-accounts']),
  // E-invoices (edition feature books-peppol): one that was sent, failed or arrived.
  peppol_registration: inv(['accounting', 'peppol']),
  peppol_message: inv(['accounting', 'peppol'], ['accounting', 'documents'], ['accounting', 'bills'], ['accounting', 'invoices'], ['accounting', 'todo']),
  fixed_asset: inv(['accounting', 'fixed-assets']),
  accounting_dimension: inv(['accounting', 'dimensions']),
  invoice_template: inv(['accounting', 'invoice-templates']),
  payroll_import: inv(['accounting', 'payroll'], ['accounting', 'journal-entries']),
  payroll_connection: inv(['accounting', 'payroll']),
  // Brazil: NF-e / NFS-e issued for invoices, and NF-e received from suppliers.
  fiscal_document: inv(['accounting', 'fiscal-documents'], ['accounting', 'invoices']),
  received_fiscal_document: inv(['accounting', 'received-fiscal-documents'], ['accounting', 'bills']),

  // =========================================================================
  // WeldStash — WMS
  // =========================================================================
  warehouse: inv(['weldstash', 'warehouses'], ['weldstash', 'stock']),
  // Runtime inventory routes publish `inventory` (not `wms_inventory`). Keep
  // both keys so either emitter refreshes stock/movements.
  inventory: inv(['weldstash', 'stock'], ['weldstash', 'movements']),
  wms_inventory: inv(['weldstash', 'stock'], ['weldstash', 'movements']),
  // stash-api's product routes (and WeldCommerce's, on Rust) publish `product`,
  // also for a variant change. Catalog twin `wms_product` covers
  // connectors/future emitters.
  product: inv(['weldstash', 'products'], ['weldstash', 'stock'], ['weldcommerce', 'products']),
  wms_product: inv(['weldstash', 'products'], ['weldstash', 'stock']),
  wms_adjustment: inv(['weldstash', 'stock'], ['weldstash', 'movements']),
  picklist: inv(['weldstash', 'pickLists'], ['weldstash', 'stock']),
  wms_inventory_movement: inv(['weldstash', 'movements'], ['weldstash', 'stock']),
  // Provisional — no dedicated platform list hooks yet (API/agents).
  picker: inv(['weldstash', 'pickers']),
  putaway: inv(['weldstash', 'putaway'], ['weldstash', 'stock']),
  warehouse_zone: inv(['weldstash', 'zones'], ['weldstash', 'warehouses']),
  wms_location: inv(
    ['weldstash', 'locations'],
    ['weldstash', 'warehouses'],
    ['weldstash', 'stock'],
  ),
  wms_cycle_count: inv(['weldstash', 'cycle-counts'], ['weldstash', 'stock']),
  wms_order: inv(['weldstash', 'orders']),
  wms_category: inv(['weldstash', 'categories'], ['weldstash', 'products']),
  // Purchasing and replenishment (purchasingKeys / replenishmentKeys in
  // use-purchasing-queries.ts and use-replenishment-queries.ts).
  product_supplier: inv(['weldstash', 'purchasing', 'product-suppliers'], ['weldstash', 'replenishment', 'plans']),
  reorder_rule: inv(['weldstash', 'replenishment', 'rules'], ['weldstash', 'replenishment', 'plans']),
  replenishment_settings: inv(['weldstash', 'replenishment', 'settings'], ['weldstash', 'replenishment', 'plans']),
  replenishment_run: inv(['weldstash', 'replenishment', 'runs'], ['weldstash', 'replenishment', 'plans']),
  sales_history_import: inv(['weldstash', 'replenishment', 'imports']),

  // =========================================================================
  // WeldCommerce (commerceKeys in use-commerce-queries.ts)
  // =========================================================================
  // Products and variants refresh through `product` above. A category change
  // also moves which categories a product shows.
  category: inv(['weldcommerce', 'categories'], ['weldcommerce', 'products']),
  // Orders (phase 2): the list, the panel and the quote cache; the overview
  // counts them, and WeldStash's order list reads the same orders. A code's
  // use count moves with an order, so the discounts refresh too.
  // Payments and refunds of an order change with it (`['weldcommerce', 'payments', 'order', id]`).
  order: inv(['weldcommerce', 'orders'], ['weldcommerce', 'overview'], ['weldcommerce', 'discounts'], ['weldcommerce', 'payments'], ['weldstash', 'orders']),
  discount: inv(['weldcommerce', 'discounts']),
  // The order number prefix, the next number and the default currency (Settings → Apps → WeldCommerce).
  commerce_settings: inv(['weldcommerce', 'settings']),
  // Sales channels (phase 4): the list, the keys and the shipping rates share one cache; an order shows its channel's name.
  commerce_channel: inv(['weldcommerce', 'channels'], ['weldcommerce', 'orders']),
  commerce_channel_key: inv(['weldcommerce', 'channels']),
  commerce_shipping_rate: inv(['weldcommerce', 'channels']),
  // The Mollie connection and the payment queries share the `payments` prefix (phase 5).
  commerce_payment_connection: inv(['weldcommerce', 'payments']),
  // B2B buyers and the company's approval threshold (phase 6); order approvals invalidate through `order`.
  commerce_buyer: inv(['weldcommerce', 'buyers']),
  commerce_company_settings: inv(['weldcommerce', 'company-settings']),
  // The online store (onlineStoreKeys in use-online-store-queries.ts). The
  // editor seeds its draft and revision once, and a page's sections join it
  // only when not loaded yet, so a refetch never overwrites unsaved edits.
  storefront_site: inv(['weldcommerce', 'online-store', 'sites'], ['weldcommerce', 'online-store', 'versions']),
  storefront_page: inv(['weldcommerce', 'online-store', 'pages'], ['weldcommerce', 'online-store', 'sites', 'list']),
  storefront_menu: inv(['weldcommerce', 'online-store', 'menus'], ['weldcommerce', 'online-store', 'sites', 'list']),
  storefront_redirect: inv(['weldcommerce', 'online-store', 'redirects']),
  storefront_host: inv(['weldcommerce', 'online-store', 'hosts'], ['weldcommerce', 'online-store', 'sites']),
  storefront_deployment: inv(['weldcommerce', 'online-store', 'deployments'], ['weldcommerce', 'online-store', 'sites']),

  // =========================================================================
  // WeldDesk — Helpdesk
  // =========================================================================
  ticket: { invalidate: [helpdeskKeys.all] },
  helpdesk_ticket: { invalidate: [helpdeskKeys.all] },
  conversation: inv(['helpdesk', 'conversations']),
  helpdesk_conversation: { invalidate: [helpdeskKeys.all] },
  helpdesk_conversation_message: { invalidate: [helpdeskKeys.all] },
  helpdesk_message: inv(['helpdesk', 'tickets']),
  helpdesk_agent: inv(['helpdesk', 'agents']),
  helpdesk_article: inv(['helpdesk', 'articles'], ['helpdesk', 'help-articles']),
  helpdesk_contact: inv(['helpdesk', 'contacts']),
  helpdesk_folder: inv(['helpdesk', 'folders'], ['helpdesk', 'help-folders']),
  helpdesk_news: inv(['helpdesk', 'news']),
  helpdesk_settings: inv(['helpdesk', 'settings']),
  // Scheduled report emails: the list refreshes when someone else changes a schedule.
  helpdesk_report_schedule: inv(['helpdesk', 'reports', 'schedules']),
  helpdesk_ticket_type: inv(['helpdesk', 'ticket-types']),
  helpdesk_widget: inv(['helpdesk', 'widgets'], ['helpdesk', 'widget', 'settings']),
  helpdesk_workflow: inv(['helpdesk-automation']),
  department: inv(['helpdesk', 'departments'], ['helpdesk', 'department-inbox-counts']),
  canned_response: inv(['helpdesk', 'canned-responses']),
  helpdesk_announcement: inv(['helpdesk', 'announcements']),
  helpdesk_faq: inv(['helpdesk', 'faqs']),
  helpdesk_feedback: inv(['helpdesk', 'feedback']),
  helpdesk_review: inv(['helpdesk', 'reviews']),
  helpdesk_analytics_report: inv(['helpdesk', 'analytics', 'reports']),
  helpcenter_settings: inv(['helpdesk', 'helpcenter']),
  // Phase 2 — remaining catalog types. `helpdesk_email` matches inline
  // queryKeys in welddesk email settings; ticket_note / sla /
  // satisfaction_survey reserve kebab prefixes consistent with helpdeskKeys
  // (no dedicated list hooks yet) and bump tickets/analytics where UI surfaces them.
  ticket_note: inv(['helpdesk', 'ticket-notes'], ['helpdesk', 'tickets']),
  sla: inv(['helpdesk', 'slas']),
  satisfaction_survey: inv(
    ['helpdesk', 'satisfaction-surveys'],
    ['helpdesk', 'analytics'],
  ),
  helpdesk_email: inv(['helpdesk', 'email']),

  // WeldDesk webchat — list + open conversation pane. A ticket's problem link
  // and its service request (item, approval, tasks) change through the
  // conversation's own events, so their panels and the lists built on them
  // (a problem's incidents, the problem lists' counts, the approvals) follow.
  desk_conversation: {
    invalidate: [
      deskKeys.conversations(),
      ['desk', 'problems', 'conversation'],
      ['desk', 'problems', 'incidents'],
      ['desk', 'problems', 'list'],
      ['desk', 'catalog', 'request'],
      ['desk', 'catalog', 'approvals'],
    ],
    updateDetail: detailUpdater(deskKeys.conversationDetail),
    remove: detailRemover(deskKeys.conversationDetail),
  },
  desk_message: {
    invalidate: [deskKeys.conversations()],
    updateDetail: (qc, _entityId, data) => {
      const conversationId = (data as { conversationId?: string } | null)?.conversationId;
      if (!conversationId) return;
      qc.invalidateQueries({ queryKey: deskKeys.conversationDetail(conversationId) as unknown as unknown[] });
    },
  },
  desk_widget: inv(['desk', 'widget']),
  // A problem's own changes (created, edited, deleted). A ticket linked or
  // unlinked arrives as desk_conversation, above.
  desk_problem: inv(['desk', 'problems']),
  // A catalogue item's own changes. A request's approval and tasks arrive as
  // desk_conversation, above.
  desk_catalog_item: inv(['desk', 'catalog']),
  // Settings → Apps → WeldDesk → Phone → "Your own phone system".
  sip_trunk: inv(['desk', 'phone', 'sip-trunks']),

  // =========================================================================
  // WeldMail
  // (per-user inbox live-updates also flow through useMailRealtime's personal
  //  topic; these workspace entries cover shared-mailbox / cross-user cases.
  //  Inbound also dual-publishes hub email:created — keep mail:new for toasts.)
  // =========================================================================
  email: inv(['mail']),
  mail_account: inv(['mail', 'accounts']),
  mail_attachment: inv(['mail', 'attachments']),
  mail_domain: inv(['mail', 'domains']),
  // A source marked in a domain's DMARC reports (ADR MAIL-015): its summary.
  mail_dmarc_source: inv(['mail', 'domains']),
  mail_draft: inv(['mail', 'drafts']),
  mail_folder: inv(['mail']),
  // An email group (ADR MAIL-017): the groups list and the From picker's send-as choices.
  mail_group: inv(['mail', 'groups']),
  mail_label: inv(['mail', 'labels']),
  mail_security_settings: inv(['mail', 'security']),
  mail_signature: inv(['mail', 'signatures']),
  email_follow_up: inv(['mail']),
  email_rule: inv(['mail', 'rules']),
  email_template: inv(['mail', 'templates']),

  // =========================================================================
  // WeldMeet — Meetings & Calendar
  // =========================================================================
  meeting: { invalidate: [weldmeetKeys.all] },
  meeting_session: { invalidate: [weldmeetKeys.all] },
  meeting_message: inv(['meeting-chat']),
  // WeldMeet's settings: `meetingSettingsKeys.all` in use-meeting-settings-queries.
  meeting_settings: inv(['meeting-settings']),
  // DB waitlist CRUD (portal / admin). Live admit UI is RealtimeKit
  // participants.waitlisted — provisional weldmeet root for catalog completeness.
  meeting_waitlist: inv(weldmeetKeys.all),
  calendar_event: { invalidate: [calendarKeys.all] },
  calendar: inv(['user-calendars'], ['calendar']),
  // Booking list hooks removed (W5b); keep calendar so event-side effects refresh.
  calendar_booking: inv(['calendar']),
  calendar_booking_page: inv(['booking-pages']),
  calendar_share: inv(['user-calendars']),

  // =========================================================================
  // Workspace — Notifications, Automation (WeldFlow workflows), Settings
  // =========================================================================
  notification: { invalidate: [notificationKeys.all] },
  digest_settings: inv(['task-digest', 'settings']),
  workspace_settings: inv(['settings', 'workspace']),
  workflow: inv(
    ['automation', 'workflows'],
    ['automation', 'workflow-stats'],
    ['automation', 'workflows-chaining'],
  ),
  workflow_execution: inv(['automation', 'executions'], ['automation', 'dashboard']),
  workflow_integration: inv(['automation', 'integrations']),
  workflow_schedule: inv(['automation', 'schedules']),
  workflow_template: inv(['automation', 'templates'], ['automation', 'template-categories']),
  workflow_trigger: inv(['automation', 'triggers']),
  workflow_variable: inv(['automation', 'variables']),
  workflow_webhook: inv(['automation', 'webhooks']),
  // WeldConnect › Connectors — connectorKeys.all in use-connector-queries.ts
  connector_connection: inv(['connectors']),

  // =========================================================================
  // WeldHost — Domains, DNS, VoIP
  // =========================================================================
  // hostKeys: domains / dashboard / nested dns under domains/:id/dns.
  // VoIP uses phoneNumberKeys + portingKeys (not under hostKeys).
  domain: inv(['host', 'domains'], ['host', 'dashboard']),
  domain_forward: inv(['host', 'domains']),
  domain_transfer: inv(['host']),
  dns_record: inv(['host']),
  dns_zone: inv(['host']),
  // No list hooks yet; domain detail shows emailForwardingEnabled flag.
  email_forward: inv(['host', 'email-forwards'], ['host', 'domains']),
  voip_phone_number: inv(['phone-numbers'], ['crm', 'voip-calls', 'phone-numbers']),
  voip_porting_order: inv(['porting']),
  // A number's registration identities, addresses and documents (DIDWW).
  voip_registration: inv(['phone-numbers', 'registration']),

  // =========================================================================
  // Drive — Files & Folders (+ native rich-text docs)
  // =========================================================================
  file: inv(['drive']),
  folder: inv(['drive']),
  // A file's public link made, changed or turned off: the Share dialog's link section.
  file_link: inv(['drive', 'public-link']),
  // Settings → Apps → WeldDrive; turning public links off ends every link.
  drive_settings: inv(['drive', 'settings'], ['drive', 'public-link']),
  // Documents (`docs` table). Create also publishes `file`. The old editor
  // (useHtmlDoc) is local; an open WeldDocs document is live over its own room
  // socket, so this only refreshes the lists.
  doc: inv(['welddocs'], ['drive']),
  // A version named, renamed or saved by a restore: the version history panels.
  doc_version: inv(['welddocs', 'versions']),
  // WeldSheets spreadsheets (create/rename/trash also publish `file`). An
  // open sheet is live over its own room socket; this only refreshes lists.
  sheet: inv(['weldsheets'], ['drive']),
  // A version named, renamed or saved by a restore: the version history panel.
  sheet_version: inv(['weldsheets', 'versions']),
  // WeldBoard boards (create/rename/trash also publish `file`). An open board
  // is live over its own room socket; this only refreshes the lists.
  board: inv(['weldboard'], ['drive']),
  board_version: inv(['weldboard', 'versions']),
  // WeldSlides decks (create/rename/trash also publish `file`). An open deck is live
  // over its own room socket; this only refreshes the lists, the publication and the shows.
  presentation: inv(['weldslides'], ['drive']),
  presentation_version: inv(['weldslides', 'versions']),
  presentation_show: inv(['weldslides', 'shows']),
  presentation_poll_response: inv(['weldslides', 'shows']),
  presentation_settings: inv(['weldslides', 'settings']),
  // WeldPhotos: photoKeys in use-photo-queries.ts. An album event also changes which photos are seen.
  photo: inv(['weldphotos']),
  photo_album: inv(['weldphotos']),
  // WeldVPN: vpnKeys in use-vpn-queries.ts.
  vpn_office: inv(['weldvpn']),
  vpn_device: inv(['weldvpn']),
  brand_kit: inv(['brand-kit']),
  // A connected table added, changed or removed: the data sources panel.
  sheet_data_source: inv(['weldsheets', 'data-sources']),

  // WeldSign — weldsignKeys.all in use-weldsign-queries.ts. The payload has
  // ids and status only, so any change refetches the mounted WeldSign queries.
  sign_envelope: inv(['weldsign']),
  // Templates share the root: the template list and detail keys sit under it.
  sign_template: inv(['weldsign']),

  // WeldPanel — the root of use-weldpanel-queries.ts. The payload has ids,
  // name, kind and status only, so a change refetches the mounted projects.
  panel_project: inv(['weldpanel']),
  // Saved objects refresh their own branch of weldpanelKeys. Dashboards show
  // reports on their tiles, so a report change refreshes them too; secret keys
  // sit under the project detail.
  panel_report: inv(['weldpanel', 'reports'], ['weldpanel', 'dashboards']),
  panel_dashboard: inv(['weldpanel', 'dashboards']),
  panel_cohort: inv(['weldpanel', 'cohorts']),
  panel_event_definition: inv(['weldpanel', 'lexicon']),
  panel_heatmap_page: inv(['weldpanel', 'heatmap-pages']),
  panel_key: inv(['weldpanel', 'projects']),
  // Data definitions (use-weldpanel-analysis-queries.ts). Custom events,
  // computed properties and path rules change what a spec compiles to, so the
  // cached query results refresh with them.
  panel_custom_event: inv(['weldpanel', 'custom-events'], ['weldpanel', 'query']),
  panel_computed_property: inv(['weldpanel', 'computed-properties'], ['weldpanel', 'query']),
  panel_path_rule: inv(['weldpanel', 'path-rules'], ['weldpanel', 'query']),
  panel_group_type: inv(['weldpanel', 'group-types'], ['weldpanel', 'groups']),
  // WeldCRM links (use-weldpanel-crm-links-queries.ts, ADR PANEL-017): a link
  // changes the WeldCRM section, the WeldCRM person's and company's views, and
  // the company in a group panel's header.
  panel_crm_link: inv(['weldpanel', 'crm-links'], ['weldpanel', 'groups', 'profile']),
  panel_metric_tree: inv(['weldpanel', 'metric-trees']),
  // Collaboration and monitoring (use-weldpanel-collab-queries.ts). Domains
  // sit under the project detail.
  panel_annotation: inv(['weldpanel', 'annotations']),
  panel_comment: inv(['weldpanel', 'comments']),
  panel_share_link: inv(['weldpanel', 'share-links']),
  panel_alert: inv(['weldpanel', 'alerts']),
  panel_subscription: inv(['weldpanel', 'subscriptions']),
  panel_export: inv(['weldpanel', 'exports']),
  panel_custom_domain: inv(['weldpanel', 'projects']),

  // WeldMerge — the root of use-weldmerge-queries.ts. Every object shares the
  // root: issues, teams, labels, cycles, comments, connections, repositories and
  // the pull request mirror feed the inbox, board and detail pages alike, and the
  // payloads carry ids only, so any change refetches the mounted WeldMerge queries.
  merge_team: inv(['weldmerge']),
  merge_issue: inv(['weldmerge']),
  merge_comment: inv(['weldmerge']),
  merge_label: inv(['weldmerge']),
  merge_cycle: inv(['weldmerge']),
  merge_connection: inv(['weldmerge']),
  merge_repository: inv(['weldmerge']),
  merge_pull_request: inv(['weldmerge']),

  // WeldForms: weldformsKeys.all in use-weldforms-queries.ts. Every object
  // shares the root: lists, the builder's form, themes, responses, invitations
  // and integrations all refetch when anything in the module changes. The
  // builder ignores a refetch of the form while it holds unsaved edits.
  form: inv(['weldforms']),
  form_folder: inv(['weldforms']),
  form_theme: inv(['weldforms']),
  form_response: inv(['weldforms']),
  form_invitation: inv(['weldforms']),
  form_integration: inv(['weldforms']),
  form_domain: inv(['weldforms']),
  // Releases, issue record links and chat subscriptions live under the same
  // root (use-weldmerge-across-queries.ts keys them under weldmergeKeys.all).
  merge_release: inv(['weldmerge']),
  merge_record_link: inv(['weldmerge']),
  merge_chat_subscription: inv(['weldmerge']),
  // Security scanning: use-merge-security-queries.ts keys sit under the same root.
  merge_scan: inv(['weldmerge']),
  merge_finding: inv(['weldmerge']),
  merge_security_settings: inv(['weldmerge']),

  // =========================================================================
  // WeldKnow — Workspace knowledge base / wiki
  // =========================================================================
  knowledge_space: inv(knowledgeKeys.spaces(), knowledgeKeys.tree()),
  // Joining, leaving or a role change alters which spaces (and so which pages
  // and favorites) a person can reach; `spaces` also covers the members lists.
  knowledge_space_member: inv(knowledgeKeys.spaces(), knowledgeKeys.tree(), knowledgeKeys.favorites()),
  knowledge_page: {
    // Structural changes (created/deleted/moved/restored) all reshuffle the
    // sidebar tree; `updated` (title/icon/content) also needs
    // the tree invalidated since it carries title/icon for the sidebar rows.
    // `pages` prefix covers pageDetail + versions list queries.
    invalidate: [
      knowledgeKeys.tree(),
      knowledgeKeys.favorites(),
      knowledgeKeys.pages(),
      // What waits for the person, never an answer: that costs a model call.
      ['knowledge', 'assistant', 'today'],
      ['knowledge', 'assistant', 'questions'],
    ],
    updateDetail: detailUpdater(knowledgeKeys.pageDetail),
    remove: detailRemover(knowledgeKeys.pageDetail),
  },

  // =========================================================================
  // WeldSocial — socialKeys.all = ['social'] in use-social-queries.ts
  // =========================================================================
  social_account: inv(['social']),
  social_approval: inv(['social']),
  social_campaign: inv(['social']),
  social_media: inv(['social']),
  social_post: inv(['social']),
  social_settings: inv(['social']),
  social_team_member: inv(['social']),

  // =========================================================================
  // WeldAds — weldadsKeys.all in use-weldads-queries.ts
  // =========================================================================
  ad_platform_connection: inv(['weldads']),
  ad_account: inv(['weldads']),
  ad_campaign: inv(['weldads']),

  // =========================================================================
  // WeldHR — weldhrKeys.all in use-weldhr-queries.ts. Payloads carry ids
  // only, so every hr_* topic simply refetches the mounted WeldHR queries.
  // =========================================================================
  hr_employee: inv(['weldhr']),
  hr_client_assignment: inv(['weldhr']),
  hr_checklist: inv(['weldhr']),
  hr_attendance: inv(['weldhr']),
  hr_leave_request: inv(['weldhr']),
  hr_shift_request: inv(['weldhr']),
  hr_open_shift: inv(['weldhr']),
  hr_announcement: inv(['weldhr']),
  hr_declaration: inv(['weldhr']),
  hr_absence: inv(['weldhr']),
  hr_coaching_log: inv(['weldhr']),
  hr_evaluation: inv(['weldhr']),
  hr_kpi_value: inv(['weldhr']),
  hr_milestone: inv(['weldhr']),
  // Payroll queries live under ['weldhr', 'payroll'] (use-weldhr-payroll-queries.ts).
  hr_pay_run: inv(['weldhr']),
  hr_payslip: inv(['weldhr']),
  hr_payroll_filing: inv(['weldhr']),

  // =========================================================================
  // WeldReach — reachKeys.all in use-reach-queries.ts (the campaign, prospect
  // and inbox hooks build on the same root). Payloads carry ids only, so every
  // reach_* topic refetches the mounted WeldReach queries.
  // =========================================================================
  reach_campaign: inv(['reach']),
  reach_mailbox: inv(['reach']),
  reach_domain: inv(['reach']),
  reach_prospect: inv(['reach']),
  reach_reply: inv(['reach']),

  // =========================================================================
  // WeldBound — ['bound', …] query keys. A subscription change moves the
  // contact list, the topics' subscriber counts and the overview; a campaign
  // change moves its list and the overview.
  // =========================================================================
  bound_campaign: inv(['bound', 'campaigns'], ['bound', 'overview']),
  bound_subscription: inv(['bound', 'contacts'], ['bound', 'topics'], ['bound', 'overview']),
  bound_topic: inv(['bound', 'topics']),
  bound_template: inv(['bound', 'templates']),
  bound_import: inv(['bound', 'imports']),
  bound_settings: inv(['bound', 'settings'], ['bound', 'sending']),
  bound_suppression: inv(['bound', 'suppressions'], ['bound', 'contacts']),
  bound_publishable_key: inv(['bound', 'keys']),

  // =========================================================================
  // WeldData — welddataKeys.all in use-welddata-queries.ts
  // =========================================================================
  welddata_list: inv(['welddata']),
  welddata_lead: inv(['welddata']),
  welddata_column: inv(['welddata']),

  // =========================================================================
  // WeldApps — userAppsKeys + installedAppsKeys (install mutates both)
  // =========================================================================
  user_app: inv(['user-apps'], ['installed-apps']),
};
