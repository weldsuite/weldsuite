/**
 * @weldsuite/permissions — App registry (per-app permission matrix)
 *
 * Single source of truth for which permission objects each app exposes. An
 * object registered in an app is granted per app (`weldcrm:companies:read`);
 * an object registered in no app is workspace-level and keeps its plain key
 * (`team:read`, `billing:manage`, `weldagent:use`, …).
 *
 * An object may belong to several apps — that is the point: `companies` can
 * be granted in WeldCRM and withheld in WeldDesk. Register an object in an
 * app only when that app's screens actually read or write it; the role editor
 * shows one matrix row per (app, object) pair from this list.
 *
 * Drives: app-scoped checks (./app-scope.ts), the role/member editor matrix,
 * and the per-app data migration (./app-migration.ts).
 */

import type { PermissionAppDefinition } from './types';

/** Request header carrying the caller's app code (platform + mobile apps). */
export const APP_CONTEXT_HEADER = 'X-Weld-App';

/**
 * Header value for requests that deliberately carry no app context (the
 * workspace shell's own widgets, settings) even when made from inside a module.
 */
export const WORKSPACE_APP_CONTEXT = 'workspace';

// Object lists follow what each module's screens call: its own hooks plus the
// shared record panels it opens. `analytics` is the app's Analytics overview
// (ADR EVT-023): every app with business numbers has it, so
// `<app>:analytics:read` is granted per app; the documents, Drive, Pass, Host
// and WeldPanel (analytics is its whole product) don't. Generic cross-module
// lookups (WeldChat resolving any entity's title, the workspace shell's
// header widgets) are left out on purpose; those requests fall back to the
// any-app check.
export const PERMISSION_APPS: readonly PermissionAppDefinition[] = [
  {
    code: 'weldcrm',
    label: 'WeldCRM',
    objects: [
      'companies', 'people', 'contacts', 'leads', 'opportunities', 'activities',
      'pipelines', 'quotes', 'lists', 'telephony', 'tasks', 'workflows', 'analytics',
    ],
  },
  {
    // The rebuilt WeldCommerce (ADR COM-009); `products` and `orders` are
    // objects of WeldStash too, which fulfils the orders.
    code: 'weldcommerce',
    label: 'WeldCommerce',
    objects: ['products', 'categories', 'orders', 'discounts', 'commerce_settings', 'commerce_channels', 'websites', 'companies', 'people', 'analytics'],
  },
  {
    code: 'weldstash',
    label: 'WeldStash',
    objects: [
      'products', 'inventory', 'warehouses', 'picklists', 'locations', 'suppliers',
      'orders', 'purchase_orders', 'parcels', 'carriers', 'boxes', 'returns', 'pickups', 'integrations', 'analytics',
    ],
  },
  {
    code: 'weldbooks',
    label: 'WeldBooks',
    objects: ['entities', 'invoices', 'bills', 'journal', 'accounts', 'banking', 'reports', 'settings', 'taxes', 'tax_ids', 'analytics'],
  },
  {
    code: 'welddesk',
    label: 'WeldDesk',
    objects: [
      'tickets', 'conversations', 'problems', 'articles', 'agents', 'departments', 'slas', 'settings',
      'companies', 'people', 'activities', 'telephony', 'workflows', 'integrations', 'analytics',
    ],
  },
  {
    code: 'weldflow',
    label: 'WeldFlow',
    objects: [
      'projects', 'tasks', 'milestones', 'time', 'files', 'companies', 'channels',
      'messages', 'integrations', 'portfolio', 'project_templates', 'analytics',
    ],
  },
  {
    code: 'weldmail',
    label: 'WeldMail',
    objects: [
      'accounts', 'messages', 'templates', 'companies', 'people', 'contacts',
      'opportunities', 'pipelines', 'activities', 'channels', 'tasks', 'events',
      'calendars', 'domains', 'analytics',
    ],
  },
  {
    code: 'weldchat',
    label: 'WeldChat',
    objects: ['channels', 'messages', 'settings', 'tasks', 'agents', 'analytics'],
  },
  {
    code: 'weldmeet',
    label: 'WeldMeet',
    objects: ['meetings', 'sessions', 'recordings', 'people', 'calendars', 'analytics'],
  },
  {
    code: 'weldcalendar',
    label: 'WeldCalendar',
    objects: ['events', 'calendars', 'bookings', 'meetings', 'tasks', 'people', 'integrations', 'analytics'],
  },
  {
    code: 'weldcall',
    label: 'WeldCall',
    objects: ['activities', 'telephony', 'analytics'],
  },
  {
    code: 'welddrive',
    label: 'WeldDrive',
    objects: ['files', 'folders'],
  },
  {
    code: 'weldconnect',
    label: 'WeldConnect',
    objects: [
      'workflows', 'workflow-executions', 'workflow-templates', 'workflow-variables',
      'workflow-webhooks', 'integrations', 'entities', 'accounts', 'analytics',
    ],
  },
  {
    code: 'weldhost',
    label: 'WeldHost',
    objects: ['domains', 'dns', 'email', 'transfers'],
  },
  {
    code: 'weldsocial',
    label: 'WeldSocial',
    objects: ['accounts', 'posts', 'campaigns', 'analytics'],
  },
  {
    code: 'weldads',
    label: 'WeldAds',
    objects: ['ad_accounts', 'ad_campaigns', 'analytics'],
  },
  {
    code: 'weldknow',
    label: 'WeldKnow',
    objects: ['knowledge', 'analytics'],
  },
  {
    code: 'welddata',
    label: 'WeldData',
    objects: ['prospects', 'lists', 'companies', 'analytics'],
  },
  {
    code: 'weldpass',
    label: 'WeldPass',
    objects: ['secrets', 'passwords'],
  },
  {
    code: 'weldsheets',
    label: 'WeldSheets',
    objects: ['sheets'],
  },
  {
    code: 'welddocs',
    label: 'WeldDocs',
    objects: ['docs'],
  },
  {
    code: 'weldboard',
    label: 'WeldBoard',
    objects: ['boards'],
  },
  {
    code: 'weldslides',
    label: 'WeldSlides',
    objects: ['presentations'],
  },
  {
    code: 'weldphotos',
    label: 'WeldPhotos',
    objects: ['photos'],
  },
  {
    code: 'weldvpn',
    label: 'WeldVPN',
    objects: ['vpn'],
  },
  {
    code: 'weldsign',
    label: 'WeldSign',
    objects: ['sign_envelopes', 'sign_templates', 'analytics'],
  },
  {
    code: 'weldforms',
    label: 'WeldForms',
    objects: ['forms', 'form_responses', 'analytics'],
  },
  {
    code: 'weldpanel',
    label: 'WeldPanel',
    objects: ['panel_projects', 'panel_reports', 'panel_recordings', 'panel_people'],
  },
  {
    code: 'weldmerge',
    label: 'WeldMerge',
    objects: ['merge_issues', 'merge_pull_requests', 'merge_releases', 'merge_teams', 'merge_connections', 'merge_security', 'analytics'],
  },
  {
    code: 'weldreach',
    label: 'WeldReach',
    objects: ['reach_campaigns', 'reach_prospects', 'reach_inbox', 'reach_mailboxes', 'reach_settings', 'analytics'],
  },
  {
    // Email marketing to people who opted in (weldsuite-documentation/plans/weldbound.md).
    code: 'weldbound',
    label: 'WeldBound',
    objects: ['bound_campaigns', 'bound_templates', 'bound_contacts', 'bound_send', 'bound_settings', 'analytics'],
  },
  {
    code: 'weldhr',
    label: 'WeldHR',
    objects: ['employees', 'attendance', 'leave', 'declarations', 'absences', 'coaching', 'evaluations', 'announcements', 'payroll', 'companies', 'people', 'analytics'],
  },
  {
    // The cross-app dashboard of every installed app's headline numbers (ADR EVT-023).
    // It reads each app's own analytics routes, so it holds no records of its own:
    // `weldinsights:dashboards:read` opens the page, `<app>:analytics:read` decides
    // which apps' numbers are on it.
    code: 'weldinsights',
    label: 'WeldInsights',
    objects: ['dashboards'],
  },
];

/**
 * Old / alternative app codes still found in URLs, installed-app rows and
 * mobile clients, mapped onto the canonical code above. Mirrors
 * LEGACY_CODE_ALIASES in apps/web/platform/lib/apps/app-registry.ts, plus
 * the platform's `social` route segment.
 */
export const APP_CODE_ALIASES: Readonly<Record<string, string>> = {
  crm: 'weldcrm',
  commerce: 'weldcommerce',
  wms: 'weldstash',
  stash: 'weldstash',
  weldwms: 'weldstash',
  weldparcel: 'weldstash',
  parcel: 'weldstash',
  accounting: 'weldbooks',
  books: 'weldbooks',
  helpdesk: 'welddesk',
  desk: 'welddesk',
  projects: 'weldflow',
  task: 'weldconnect',
  tasks: 'weldconnect',
  connect: 'weldconnect',
  mail: 'weldmail',
  chat: 'weldchat',
  meet: 'weldmeet',
  calendar: 'weldcalendar',
  call: 'weldcall',
  drive: 'welddrive',
  data: 'welddata',
  host: 'weldhost',
  social: 'weldsocial',
  knowledge: 'weldknow',
  know: 'weldknow',
  bound: 'weldbound',
};

// ---------------------------------------------------------------------------
// Lookups (built once)
// ---------------------------------------------------------------------------

const APP_BY_CODE: ReadonlyMap<string, PermissionAppDefinition> = new Map(
  PERMISSION_APPS.map((a) => [a.code, a]),
);

const APPS_BY_OBJECT: ReadonlyMap<string, readonly string[]> = (() => {
  const map = new Map<string, string[]>();
  for (const app of PERMISSION_APPS) {
    for (const object of app.objects) {
      const apps = map.get(object) ?? [];
      apps.push(app.code);
      map.set(object, apps);
    }
  }
  return map;
})();

const EMPTY: readonly string[] = [];

/** Is `code` a canonical app code? (Aliases are not.) */
export function isAppCode(code: string): boolean {
  return APP_BY_CODE.has(code);
}

/** Canonical app code for a code or alias (case-insensitive), else null. */
export function normalizeAppCode(code: string): string | null {
  const lower = code.trim().toLowerCase();
  if (APP_BY_CODE.has(lower)) return lower;
  return APP_CODE_ALIASES[lower] ?? null;
}

/** The registry entry for a canonical app code. */
export function getPermissionApp(code: string): PermissionAppDefinition | undefined {
  return APP_BY_CODE.get(code);
}

/** Canonical codes of every app that exposes `object` (empty = workspace-level). */
export function getAppsForObject(object: string): readonly string[] {
  return APPS_BY_OBJECT.get(object) ?? EMPTY;
}

/** True when `object` is granted per app rather than workspace-wide. */
export function isAppScopedObject(object: string): boolean {
  return APPS_BY_OBJECT.has(object);
}
