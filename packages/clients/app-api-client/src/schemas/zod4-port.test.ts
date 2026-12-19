/**
 * The move to Zod 4 (GHSA-mrhx-c7xc-m3w5, ADR API-018): every schema module
 * the port touched still loads and exports Zod schemas, and the Zod 3
 * behaviour the port kept still holds.
 */

import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import * as m_ai_settings from './ai-settings';
import * as m_app_catalog from './app-catalog';
import * as m_boards from './boards';
import * as m_books_banking_responses from './books-banking-responses';
import * as m_books_payment_runs_responses from './books-payment-runs-responses';
import * as m_books_purchases_responses from './books-purchases-responses';
import * as m_books_reports_responses from './books-reports-responses';
import * as m_books_responses from './books-responses';
import * as m_books_sales_responses from './books-sales-responses';
import * as m_books_sales_tax_responses from './books-sales-tax-responses';
import * as m_books_tax_responses from './books-tax-responses';
import * as m_calendar from './calendar';
import * as m_call_responses from './call-responses';
import * as m_chat from './chat';
import * as m_chat_entity_channels from './chat-entity-channels';
import * as m_companies from './companies';
import * as m_company_logos from './company-logos';
import * as m_connect_integrations_responses from './connect-integrations-responses';
import * as m_credits from './credits';
import * as m_custom_fields from './custom-fields';
import * as m_custom_objects from './custom-objects';
import * as m_bound from './bound';
import * as m_dashboard from './dashboard';
import * as m_desk_knowledge from './desk-knowledge';
import * as m_desk_portal from './desk-portal';
import * as m_docs from './docs';
import * as m_enrich_fields from './enrich-fields';
import * as m_flow_approvals from './flow-approvals';
import * as m_flow_portfolio from './flow-portfolio';
import * as m_flow_responses from './flow-responses';
import * as m_grid_views from './grid-views';
import * as m_host_responses from './host-responses';
import * as m_inventory_ledger from './inventory-ledger';
import * as m_legal_entities from './legal-entities';
import * as m_mail_accounts from './mail-accounts';
import * as m_mail_domains from './mail-domains';
import * as m_mail_drafts from './mail-drafts';
import * as m_mail_groups from './mail-groups';
import * as m_mail_labels from './mail-labels';
import * as m_mail_messages from './mail-messages';
import * as m_mail_responses from './mail-responses';
import * as m_mail_rules from './mail-rules';
import * as m_mail_signatures from './mail-signatures';
import * as m_mail_templates from './mail-templates';
import * as m_notification_preferences from './notification-preferences';
import * as m_outbound_mail from './outbound-mail';
import * as m_outside_eu_services from './outside-eu-services';
import * as m_phone_number_registration from './phone-number-registration';
import * as m_pickers from './pickers';
import * as m_project_closing from './project-closing';
import * as m_project_control from './project-control';
import * as m_project_governance from './project-governance';
import * as m_project_reporting from './project-reporting';
import * as m_project_schedule from './project-schedule';
import * as m_projects from './projects';
import * as m_reach from './reach';
import * as m_reach_responses from './reach-responses';
import * as m_replenishment from './replenishment';
import * as m_runtime_config from './runtime-config';
import * as m_search from './search';
import * as m_sheets from './sheets';
import * as m_shipping from './shipping';
import * as m_stash_responses from './stash-responses';
import * as m_stock_adjustments from './stock-adjustments';
import * as m_support from './support';
import * as m_tasks from './tasks';
import * as m_team_members from './team-members';
import * as m_tickets from './tickets';
import * as m_transcriptions from './transcriptions';
import * as m_user_apps from './user-apps';
import * as m_user_preferences from './user-preferences';
import * as m_warehouse_locations from './warehouse-locations';
import * as m_warehouse_zones from './warehouse-zones';
import * as m_weldagent from './weldagent';
import * as m_weldagent_parity from './weldagent-parity';
import * as m_weldconnect from './weldconnect';
import * as m_weldconnect_responses from './weldconnect-responses';
import * as m_welddata from './welddata';
import * as m_welddata_responses from './welddata-responses';
import * as m_weldforms from './weldforms';
import * as m_weldhr from './weldhr';
import * as m_weldhr_responses from './weldhr-responses';
import * as m_weldmeet_recordings from './weldmeet-recordings';
import * as m_weldmeet_responses from './weldmeet-responses';
import * as m_weldmerge from './weldmerge';
import * as m_weldmerge_across from './weldmerge-across';
import * as m_weldmerge_providers from './weldmerge-providers';
import * as m_weldpanel_crm_links from './weldpanel-crm-links';
import * as m_weldpanel_groups from './weldpanel-groups';
import * as m_weldpanel_query from './weldpanel-query';
import * as m_weldpass from './weldpass';
import * as m_weldpass_devices from './weldpass-devices';
import * as m_weldpass_passwords from './weldpass-passwords';
import * as m_weldsign from './weldsign';
import * as m_wms_suppliers from './wms-suppliers';
import * as m_workspace_agents from './workspace-agents';
import * as m_workspace_settings from './workspace-settings';
import { listTicketsQuery } from './tickets';
import { listMergeIssuesQuerySchema } from './weldmerge';
import { startRecordingSchema } from './weldmeet-recordings';

const modules: Record<string, Record<string, unknown>> = {
  'ai-settings': m_ai_settings,
  'app-catalog': m_app_catalog,
  'boards': m_boards,
  'books-banking-responses': m_books_banking_responses,
  'books-payment-runs-responses': m_books_payment_runs_responses,
  'books-purchases-responses': m_books_purchases_responses,
  'books-reports-responses': m_books_reports_responses,
  'books-responses': m_books_responses,
  'books-sales-responses': m_books_sales_responses,
  'books-sales-tax-responses': m_books_sales_tax_responses,
  'books-tax-responses': m_books_tax_responses,
  'calendar': m_calendar,
  'call-responses': m_call_responses,
  'chat': m_chat,
  'chat-entity-channels': m_chat_entity_channels,
  'companies': m_companies,
  'company-logos': m_company_logos,
  'connect-integrations-responses': m_connect_integrations_responses,
  'credits': m_credits,
  'custom-fields': m_custom_fields,
  'custom-objects': m_custom_objects,
  'bound': m_bound,
  'dashboard': m_dashboard,
  'desk-knowledge': m_desk_knowledge,
  'desk-portal': m_desk_portal,
  'docs': m_docs,
  'enrich-fields': m_enrich_fields,
  'flow-approvals': m_flow_approvals,
  'flow-portfolio': m_flow_portfolio,
  'flow-responses': m_flow_responses,
  'grid-views': m_grid_views,
  'host-responses': m_host_responses,
  'inventory-ledger': m_inventory_ledger,
  'legal-entities': m_legal_entities,
  'mail-accounts': m_mail_accounts,
  'mail-domains': m_mail_domains,
  'mail-drafts': m_mail_drafts,
  'mail-groups': m_mail_groups,
  'mail-labels': m_mail_labels,
  'mail-messages': m_mail_messages,
  'mail-responses': m_mail_responses,
  'mail-rules': m_mail_rules,
  'mail-signatures': m_mail_signatures,
  'mail-templates': m_mail_templates,
  'notification-preferences': m_notification_preferences,
  'outbound-mail': m_outbound_mail,
  'outside-eu-services': m_outside_eu_services,
  'phone-number-registration': m_phone_number_registration,
  'pickers': m_pickers,
  'project-closing': m_project_closing,
  'project-control': m_project_control,
  'project-governance': m_project_governance,
  'project-reporting': m_project_reporting,
  'project-schedule': m_project_schedule,
  'projects': m_projects,
  'reach': m_reach,
  'reach-responses': m_reach_responses,
  'replenishment': m_replenishment,
  'runtime-config': m_runtime_config,
  'search': m_search,
  'sheets': m_sheets,
  'shipping': m_shipping,
  'stash-responses': m_stash_responses,
  'stock-adjustments': m_stock_adjustments,
  'support': m_support,
  'tasks': m_tasks,
  'team-members': m_team_members,
  'tickets': m_tickets,
  'transcriptions': m_transcriptions,
  'user-apps': m_user_apps,
  'user-preferences': m_user_preferences,
  'warehouse-locations': m_warehouse_locations,
  'warehouse-zones': m_warehouse_zones,
  'weldagent': m_weldagent,
  'weldagent-parity': m_weldagent_parity,
  'weldconnect': m_weldconnect,
  'weldconnect-responses': m_weldconnect_responses,
  'welddata': m_welddata,
  'welddata-responses': m_welddata_responses,
  'weldforms': m_weldforms,
  'weldhr': m_weldhr,
  'weldhr-responses': m_weldhr_responses,
  'weldmeet-recordings': m_weldmeet_recordings,
  'weldmeet-responses': m_weldmeet_responses,
  'weldmerge': m_weldmerge,
  'weldmerge-across': m_weldmerge_across,
  'weldmerge-providers': m_weldmerge_providers,
  'weldpanel-crm-links': m_weldpanel_crm_links,
  'weldpanel-groups': m_weldpanel_groups,
  'weldpanel-query': m_weldpanel_query,
  'weldpass': m_weldpass,
  'weldpass-devices': m_weldpass_devices,
  'weldpass-passwords': m_weldpass_passwords,
  'weldsign': m_weldsign,
  'wms-suppliers': m_wms_suppliers,
  'workspace-agents': m_workspace_agents,
  'workspace-settings': m_workspace_settings,
};

describe('schema modules on Zod 4', () => {
  it.each(Object.entries(modules))('%s exports Zod schemas', (_name, mod) => {
    expect(Object.values(mod).some((value) => value instanceof z.ZodType)).toBe(true);
  });
});

describe('what the port kept from Zod 3', () => {
  it('coerces a query-string number and fills in the default', () => {
    expect(listTicketsQuery.parse({ limit: '10' }).limit).toBe(10);
    expect(listTicketsQuery.parse({}).limit).toBe(25);
  });

  it('splits a comma-separated filter before checking its values', () => {
    expect(listMergeIssuesQuerySchema.parse({ status: 'todo, done' }).status).toEqual(['todo', 'done']);
    expect(listMergeIssuesQuerySchema.safeParse({ status: 'nope' }).success).toBe(false);
  });

  it('runs an object default through the schema', () => {
    expect(startRecordingSchema.parse(undefined)).toEqual({});
  });
});
