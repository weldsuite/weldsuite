/**
 * @weldsuite/permissions — Permission Catalog
 *
 * Single source of truth for all permission definitions.
 *
 * Keys are 2-segment `object:action` (e.g. `leads:read`). Same-named modules
 * across apps are merged into a single object — see migration-map.ts for the
 * old → new mapping that produced this catalog.
 */

import { hasAppPermission } from './app-scope';
import { migratePermissionKeys } from './migration-map';
import type {
  ObjectDefinition,
  PermissionAction,
  PermissionDefinition,
  SystemRoleDefinition,
} from './types';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const STANDARD_ACTION_LABELS: Record<PermissionAction, string> = {
  read: 'View',
  create: 'Create',
  update: 'Edit',
  delete: 'Delete',
  manage: 'Manage',
};

function objectPermissions(
  object: string,
  label: string,
  actions: readonly string[] = ['read', 'create', 'update', 'delete'],
  opts: { scopeAll?: boolean } = {},
): ObjectDefinition {
  const permissions: PermissionDefinition[] = actions.map((action) => {
    const standard = STANDARD_ACTION_LABELS[action as PermissionAction];
    const actionLabel = standard ?? action;
    return {
      key: `${object}:${action}`,
      label: standard ? `${actionLabel} ${label.toLowerCase()}` : `${actionLabel} (${label.toLowerCase()})`,
    };
  });
  // `<obj>:scope:all` is the opt-in cross-owner grant. Without it a user with
  // read/update/delete can only act on rows they own (see routes/leads scopeFor).
  if (opts.scopeAll) {
    permissions.push({
      key: `${object}:scope:all`,
      label: `See all ${label.toLowerCase()} (not only their own)`,
      description: `Without this grant, the user can only read/edit ${label.toLowerCase()} they own. Grant to managers and admins who need cross-team visibility.`,
    });
  }
  return { key: object, label, permissions };
}

/** An object definition with extra, non-standard permissions after the generated ones. */
function withPermissions(base: ObjectDefinition, extra: readonly PermissionDefinition[]): ObjectDefinition {
  return { ...base, permissions: [...base.permissions, ...extra] };
}

// ---------------------------------------------------------------------------
// Permission Catalog — flat list of objects (~65 entries)
// ---------------------------------------------------------------------------

export const PERMISSION_CATALOG_OBJECTS: ObjectDefinition[] = [
  // ── Workspace settings ────────────────────────────────────────────────
  objectPermissions('general',       'General Settings',     ['read', 'update']),
  {
    key: 'team',
    label: 'Team Members',
    permissions: [
      { key: 'team:read',            label: 'View team members' },
      { key: 'team:create',          label: 'Invite team members' },
      { key: 'team:update',          label: 'Edit team members' },
      { key: 'team:delete',          label: 'Remove team members' },
      {
        key: 'team:invite_external',
        label: 'Invite external guests',
        description: 'Invite outside collaborators (clients, freelancers, vendors) into specific channels. Guests are scoped to invited channels and do not consume a paid seat.',
      },
    ],
  },
  objectPermissions('working-hours', 'Working Hours',        ['edit-self']),
  objectPermissions('teams',         'Teams & Groups',       ['read', 'create', 'update', 'delete']),
  objectPermissions('roles',         'Roles & Permissions',  ['read', 'create', 'update', 'delete']),
  objectPermissions('apikeys',       'API Keys',             ['read', 'create', 'delete']),
  objectPermissions('billing',       'Billing',              ['read', 'manage']),
  // Legal entities are core (weldsuite-documentation/plans/legal-entities.md): registered in no
  // app, like `team` and `roles`. WeldBooks' `entities` object stays for the
  // WeldBooks settings of an entity.
  {
    key: 'legal_entities',
    label: 'Legal Entities',
    permissions: [
      { key: 'legal_entities:read',   label: 'View legal entities' },
      { key: 'legal_entities:create', label: 'Create legal entities' },
      {
        key: 'legal_entities:update',
        label: 'Edit legal entities',
        description: 'Change company details, registrations and bank accounts, and make an entity the default.',
      },
      { key: 'legal_entities:delete', label: 'Archive and delete legal entities' },
      {
        key: 'legal_entities:reveal',
        label: 'Reveal full bank account numbers',
        description: 'Show the full account number of a bank account of a legal entity. Every reveal is logged.',
      },
      {
        key: 'legal_entities:manage',
        label: 'Manage access per legal entity',
        description:
          'Restrict a legal entity and choose who sees it, and with which role. Holders see a restricted entity only when they are listed on it.',
      },
    ],
  },
  {
    key: 'sso',
    label: 'Single Sign-On',
    permissions: [
      { key: 'sso:read', label: 'View single sign-on settings' },
      {
        key: 'sso:manage',
        label: 'Configure single sign-on',
        description: 'Verify the company domain, connect the identity provider and switch SSO on or off. Buying the SSO add-on also needs Manage billing.',
      },
    ],
  },

  // ── AI settings (EU and self-hosted editions, ADR AI-012) ─────────────
  // Every member sees which AI provider is in use; changing it, enabling a
  // provider outside the EU and storing the workspace's own keys needs this.
  {
    key: 'ai',
    label: 'AI settings',
    permissions: [
      {
        key: 'ai:manage',
        label: 'Manage AI providers',
        description: 'Choose the AI provider and models, enable providers outside the EU, store the workspace’s own provider keys and see AI usage.',
      },
    ],
  },

  // ── CRM ───────────────────────────────────────────────────────────────
  // `<obj>:scope:all` is an OPT-IN elevated grant — without it, a user with
  // `<obj>:read`/`update`/`delete` can only act on rows they own. Wildcards
  // (`*`, `<obj>:*`) cover it via the standard matcher; managers/admins get
  // it explicitly. Today only `customers` is enforced server-side; the
  // contacts/leads grants are pre-emptive so the model stays consistent.
  {
    key: 'leads',
    label: 'Leads',
    permissions: [
      { key: 'leads:read',      label: 'View leads' },
      { key: 'leads:create',    label: 'Create leads' },
      { key: 'leads:update',    label: 'Edit leads' },
      { key: 'leads:delete',    label: 'Delete leads' },
      {
        key: 'leads:scope:all',
        label: 'See all leads (not only their own)',
        description: "Without this grant, the user can only read/edit leads they own. Grant to managers and sales ops who need cross-team visibility.",
      },
    ],
  },
  {
    key: 'contacts',
    label: 'Contacts',
    permissions: [
      { key: 'contacts:read',      label: 'View contacts' },
      { key: 'contacts:create',    label: 'Create contacts' },
      { key: 'contacts:update',    label: 'Edit contacts' },
      { key: 'contacts:delete',    label: 'Delete contacts' },
      {
        key: 'contacts:scope:all',
        label: 'See all contacts (not only their own)',
        description: "Without this grant, the user can only read/edit contacts they own.",
      },
    ],
  },
  // ── Companies + People (Companies/People refactor) ────────────────────
  // These are the new identity-layer surfaces. During the transition the
  // `customers`/`contacts` keys above stay valid — system roles include both
  // sets so existing assignments keep working until the legacy code path is
  // removed in Phase 11 cleanup.
  {
    key: 'people',
    label: 'People',
    permissions: [
      { key: 'people:read',      label: 'View people' },
      { key: 'people:create',    label: 'Create people' },
      { key: 'people:update',    label: 'Edit people' },
      { key: 'people:delete',    label: 'Delete people' },
      {
        key: 'people:scope:all',
        label: 'See all people (not only their own)',
        description: "Without this grant, the user can only read/edit people they own.",
      },
    ],
  },
  objectPermissions('opportunities', 'Opportunities', ['read', 'create', 'update', 'delete'], { scopeAll: true }),
  objectPermissions('activities',    'Activities',    ['read', 'create', 'update', 'delete'], { scopeAll: true }),
  objectPermissions('pipelines',     'Pipelines',            ['read', 'create', 'update', 'delete', 'manage']),
  objectPermissions('quotes',        'Quotes'),
  objectPermissions('telephony',     'Phone Numbers & Porting', ['read', 'manage']),

  // ── Inventory / Commerce / Parcel — share several merged objects ──────
  objectPermissions('products',      'Products'),
  // `create`/`delete` cover creating and soft-deleting stock buckets
  // (POST/DELETE /api/inventory). They are listed explicitly because `manage`
  // is a peer action, not a superset — the matcher in engine.ts only widens on
  // a literal `*`, so without these keys the routes are grantable to nobody
  // but Owner.
  objectPermissions('inventory',     'Inventory',            ['read', 'create', 'update', 'delete', 'manage']),
  // Sales orders (WeldCommerce; WeldStash fulfils them). WeldStash's purchase
  // orders to suppliers have their own object, `purchase_orders`.
  objectPermissions('orders',        'Orders'),
  objectPermissions('purchase_orders', 'Purchase Orders'),
  objectPermissions('picklists',     'Pick Lists'),
  objectPermissions('locations',     'Locations'),
  objectPermissions('warehouses',    'Warehouses',           ['read', 'create', 'update', 'delete', 'manage']),
  objectPermissions('suppliers',     'Suppliers'),
  {
    key: 'customers',
    label: 'Customers',
    permissions: [
      { key: 'customers:read',      label: 'View customers' },
      { key: 'customers:create',    label: 'Create customers' },
      { key: 'customers:update',    label: 'Edit customers' },
      { key: 'customers:delete',    label: 'Delete customers' },
      {
        key: 'customers:scope:all',
        label: 'See all customers (not only their own)',
        description: "Without this grant, the user can only read/edit customers they own. Grant to managers, admins, and sales ops who need cross-team visibility.",
      },
    ],
  },
  // Companies — new identity-layer surface (Companies/People refactor).
  // The `customers` key above stays valid in parallel during the transition.
  {
    key: 'companies',
    label: 'Companies',
    permissions: [
      { key: 'companies:read',      label: 'View companies' },
      { key: 'companies:create',    label: 'Create companies' },
      { key: 'companies:update',    label: 'Edit companies' },
      { key: 'companies:delete',    label: 'Delete companies' },
      {
        key: 'companies:scope:all',
        label: 'See all companies (not only their own)',
        description: "Without this grant, the user can only read/edit companies they own.",
      },
    ],
  },
  objectPermissions('lists',         'Lists'),
  objectPermissions('discounts',     'Discounts'),
  objectPermissions('categories',    'Categories'),
  // WeldCommerce settings: order numbering and the default currency.
  objectPermissions('commerce_settings', 'Commerce settings', ['read', 'update']),
  // WeldCommerce sales channels, their storefront keys and shipping rates.
  objectPermissions('commerce_channels', 'Sales channels', ['read', 'create', 'update', 'delete']),
  // WeldCommerce's online store: sites, pages, menus, redirects and
  // deployments; `manage` publishes, restores, sets the visibility, manages
  // shop domains and promotes deployments.
  objectPermissions('websites',      'Online store',         ['read', 'create', 'update', 'delete', 'manage']),

  // ── Accounting (WeldBooks) ────────────────────────────────────────────
  objectPermissions('entities',      'Legal Entities',       ['read', 'create', 'update', 'delete', 'manage']),
  objectPermissions('invoices',      'Invoices'),
  objectPermissions('bills',         'Bills'),
  objectPermissions('journal',       'Journal Entries',      ['read', 'create', 'update', 'delete', 'manage']),
  objectPermissions('accounts',      'Accounts',             ['read', 'create', 'update', 'delete', 'manage']),
  objectPermissions('banking',       'Banking',              ['read', 'create', 'update', 'delete', 'manage']),
  // Fiscal periods, annual reports, VAT returns, ICP declarations and exchange
  // rates are gated on these too, so the labels name them.
  {
    key: 'reports',
    label: 'Reports',
    permissions: [
      { key: 'reports:read', label: 'View reports, fiscal periods and VAT returns' },
      { key: 'reports:create', label: 'Create fiscal periods, annual reports and VAT returns' },
      { key: 'reports:update', label: 'Close periods and file annual reports and VAT returns' },
      { key: 'reports:delete', label: 'Delete fiscal periods, annual reports and VAT returns' },
      { key: 'reports:manage', label: 'Manage reports' },
    ],
  },
  // Sales tax agencies, rates, returns, exemption certificates and 1099s.
  {
    key: 'taxes',
    label: 'Taxes',
    permissions: [
      { key: 'taxes:read', label: 'View sales tax, tax returns and 1099s' },
      { key: 'taxes:create', label: 'Create agencies, rates, certificates and returns' },
      { key: 'taxes:update', label: 'Edit agencies, rates, certificates and returns' },
      { key: 'taxes:delete', label: 'Delete agencies, rates and certificates' },
      { key: 'taxes:file', label: 'Mark tax returns and 1099s filed and record their payment' },
    ],
  },
  // Revealing a full TIN, SSN or bank account number. Kept apart from every
  // read grant (like `employees:sensitive`); each reveal is logged.
  {
    key: 'tax_ids',
    label: 'Tax IDs',
    permissions: [
      {
        key: 'tax_ids:reveal',
        label: 'Reveal full TINs, SSNs and bank account numbers',
        description: 'Every reveal is recorded in the tax ID reveal log.',
      },
    ],
  },

  // ── Helpdesk (WeldDesk) ───────────────────────────────────────────────
  objectPermissions('tickets',       'Tickets'),
  objectPermissions('conversations', 'Conversations'),
  // Problem management: the cause behind incidents, with its workaround.
  objectPermissions('problems',      'Problems'),
  objectPermissions('articles',      'Knowledge Base Articles'),
  objectPermissions('agents',        'Agents',               ['read', 'create', 'update', 'delete', 'manage']),
  objectPermissions('departments',   'Departments',          ['read', 'create', 'update', 'delete', 'manage']),
  objectPermissions('slas',          'SLAs',                 ['read', 'create', 'update', 'delete', 'manage']),
  objectPermissions('settings',      'Module Settings',      ['read', 'update', 'manage']),

  // ── Knowledge Base (WeldKnow) ─────────────────────────────────────────
  // Inside WeldKnow, teamspace membership decides who reads and writes which
  // pages. `knowledge:manage` lets an admin see every teamspace (private ones
  // too) and fix its settings and members; reading a closed or private
  // teamspace still takes joining it. Personal spaces stay sealed.
  objectPermissions('knowledge',     'Knowledge Base',       ['read', 'create', 'update', 'delete', 'manage']),

  // ── Spreadsheets (WeldSheets) ─────────────────────────────────────────
  // These open the app. Who may edit a given spreadsheet is its own sharing
  // (owner, editor, commenter, viewer); `sheets:manage` lets an admin see
  // every spreadsheet and fix its sharing.
  {
    key: 'sheets',
    label: 'Spreadsheets (WeldSheets)',
    permissions: [
      { key: 'sheets:read', label: 'Open spreadsheets', description: 'Spreadsheets this person owns or that are shared with them.' },
      { key: 'sheets:create', label: 'Create spreadsheets' },
      { key: 'sheets:update', label: 'Edit spreadsheets' },
      {
        key: 'sheets:comment',
        label: 'Comment on spreadsheets',
        description: 'Comment on spreadsheets shared with them to view, without editing them.',
      },
      { key: 'sheets:delete', label: 'Delete spreadsheets' },
      { key: 'sheets:share', label: 'Share spreadsheets' },
      {
        key: 'sheets:manage',
        label: 'Administer spreadsheets',
        description: "See every spreadsheet in the workspace and change who it is shared with.",
      },
    ],
  },

  // ── Documents (WeldDocs) ──────────────────────────────────────────────
  // These open the app. Who may edit a given document is its own sharing
  // (owner, editor, commenter, viewer); `docs:manage` lets an admin see
  // every document and fix its sharing.
  {
    key: 'docs',
    label: 'Documents (WeldDocs)',
    permissions: [
      { key: 'docs:read', label: 'Open documents', description: 'Documents this person owns or that are shared with them.' },
      { key: 'docs:create', label: 'Create documents' },
      { key: 'docs:update', label: 'Edit documents' },
      {
        key: 'docs:comment',
        label: 'Comment on documents',
        description: 'Comment on documents shared with them to view, without editing them.',
      },
      { key: 'docs:delete', label: 'Delete documents' },
      { key: 'docs:share', label: 'Share documents' },
      {
        key: 'docs:manage',
        label: 'Administer documents',
        description: "See every document in the workspace and change who it is shared with.",
      },
    ],
  },

  // ── Whiteboards (WeldBoard) ───────────────────────────────────────────
  // These open the app. Who may edit a given board is its own sharing
  // (owner, editor, commenter, viewer), or for a WeldFlow project's board
  // the project's membership; `boards:manage` lets an admin see every board
  // and fix its sharing.
  {
    key: 'boards',
    label: 'Whiteboards (WeldBoard)',
    permissions: [
      { key: 'boards:read', label: 'Open whiteboards', description: 'Whiteboards this person owns or that are shared with them.' },
      { key: 'boards:create', label: 'Create whiteboards' },
      { key: 'boards:update', label: 'Edit whiteboards' },
      {
        key: 'boards:comment',
        label: 'Comment on whiteboards',
        description: 'Comment on whiteboards shared with them to view, without editing them.',
      },
      { key: 'boards:delete', label: 'Delete whiteboards' },
      { key: 'boards:share', label: 'Share whiteboards' },
      {
        key: 'boards:manage',
        label: 'Administer whiteboards',
        description: "See every whiteboard in the workspace and change who it is shared with.",
      },
    ],
  },

  // ── Presentations (WeldSlides) ────────────────────────────────────────
  // These open the app. Who may edit a given deck is its WeldDrive file's
  // sharing (owner, editor, viewer); `presentations:share` also covers
  // publishing a deck and presenting it to an audience without accounts.
  {
    key: 'presentations',
    label: 'Presentations (WeldSlides)',
    permissions: [
      { key: 'presentations:read', label: 'Open presentations', description: 'Presentations this person owns or that are shared with them.' },
      { key: 'presentations:create', label: 'Create presentations' },
      { key: 'presentations:update', label: 'Edit presentations' },
      {
        key: 'presentations:comment',
        label: 'Comment on presentations',
        description: 'Comment on presentations shared with them to view, without editing them.',
      },
      { key: 'presentations:delete', label: 'Delete presentations' },
      {
        key: 'presentations:share',
        label: 'Share, publish and present presentations',
        description: 'Share decks, publish them with a link and present them to an audience that joins with a code.',
      },
      {
        key: 'presentations:manage',
        label: 'Administer presentations',
        description: 'See every presentation in the workspace, change who it is shared with and manage its publications.',
      },
    ],
  },

  // ── Photos (WeldPhotos) ───────────────────────────────────────────────
  // These open the app. A photo is its owner's alone until they put it in an
  // album they share; no role opens someone else's photos.
  {
    key: 'photos',
    label: 'Photos (WeldPhotos)',
    permissions: [
      { key: 'photos:read', label: 'View photos', description: 'Their own photos and videos, and the albums shared with them.' },
      { key: 'photos:create', label: 'Add photos' },
      { key: 'photos:update', label: 'Edit photos and albums', description: 'Change their own photos, and make and share albums.' },
      { key: 'photos:delete', label: 'Delete photos', description: 'Only their own.' },
    ],
  },

  // ── Office networks (WeldVPN) ─────────────────────────────────────────
  // These open the app. Which office someone reaches is set per office
  // (vpn:manage), never by a role.
  {
    key: 'vpn',
    label: 'Office networks (WeldVPN)',
    permissions: [
      { key: 'vpn:read', label: 'View WeldVPN', description: 'The offices they may reach and their own devices.' },
      { key: 'vpn:connect', label: 'Connect devices', description: 'Add and remove their own computers and phones.' },
      {
        key: 'vpn:manage',
        label: 'Administer WeldVPN',
        description: 'Add offices and gateways, choose who may reach an office, and remove any device.',
      },
    ],
  },

  // ── E-signatures (WeldSign) ───────────────────────────────────────────
  // Without `sign_envelopes:manage` a person sees the envelopes they sent and
  // the ones they are a recipient of; with it, every envelope in the
  // workspace and the WeldSign settings.
  {
    key: 'sign_envelopes',
    label: 'Signature requests (WeldSign)',
    permissions: [
      { key: 'sign_envelopes:read', label: 'View signature requests', description: 'Requests this person sent or is a recipient of.' },
      { key: 'sign_envelopes:create', label: 'Create signature requests' },
      { key: 'sign_envelopes:update', label: 'Edit draft signature requests' },
      { key: 'sign_envelopes:delete', label: 'Delete signature requests' },
      { key: 'sign_envelopes:send', label: 'Send signature requests', description: 'Counts towards the monthly WeldSign limit of the plan.' },
      { key: 'sign_envelopes:void', label: 'Void sent signature requests' },
      {
        key: 'sign_envelopes:manage',
        label: 'Administer WeldSign',
        description: 'See every signature request in the workspace and change the WeldSign settings.',
      },
    ],
  },
  objectPermissions('sign_templates', 'Signature templates'),

  // ── Forms and surveys (WeldForms) ─────────────────────────────────────
  // Answers are kept apart from forms (as PASS-002 keeps read and reveal
  // apart): someone can build and share forms, and see their counts, without
  // reading what respondents wrote. A restricted form is only visible to its
  // owner, its access list and `forms:manage`.
  {
    key: 'forms',
    label: 'Forms (WeldForms)',
    permissions: [
      { key: 'forms:read', label: 'View forms', description: 'Forms, their questions and response counts; restricted forms only when on their access list.' },
      { key: 'forms:create', label: 'Create forms' },
      { key: 'forms:update', label: 'Edit forms' },
      { key: 'forms:delete', label: 'Delete forms', description: 'Deletes the form with all its responses.' },
      { key: 'forms:publish', label: 'Publish and close forms', description: 'Completed responses count towards the monthly WeldForms limit of the plan.' },
      { key: 'forms:send', label: 'Email forms to people', description: 'Personal invitation links and reminders.' },
      {
        key: 'forms:manage',
        label: 'Administer WeldForms',
        description: 'See every form, restricted ones included, and change themes and the WeldForms settings.',
      },
    ],
  },
  {
    key: 'form_responses',
    label: 'Form responses (WeldForms)',
    permissions: [
      { key: 'form_responses:read', label: 'View form responses', description: 'The answers of every form this person can see.' },
      { key: 'form_responses:export', label: 'Export form responses' },
      { key: 'form_responses:delete', label: 'Delete form responses', description: 'Also erasing a respondent\'s data across forms.' },
    ],
  },

  // ── Product analytics (WeldPanel) ─────────────────────────────────────
  // Recordings and people are kept apart from reports: a recording shows what
  // a visitor saw and did, and a profile carries their email.
  objectPermissions('panel_projects', 'Tracked projects (WeldPanel)', ['read', 'create', 'update', 'delete', 'manage']),
  objectPermissions('panel_reports', 'Analytics reports and dashboards'),
  {
    key: 'panel_recordings',
    label: 'Session recordings (WeldPanel)',
    permissions: [
      { key: 'panel_recordings:read', label: 'Watch session recordings' },
      { key: 'panel_recordings:delete', label: 'Delete session recordings' },
    ],
  },
  {
    key: 'panel_people',
    label: 'Tracked users (WeldPanel)',
    permissions: [
      { key: 'panel_people:read', label: 'View tracked user profiles', description: 'Profiles can include the user\'s email and name.' },
      { key: 'panel_people:delete', label: 'Erase tracked users', description: 'Removes the profile, its events and its recordings (GDPR erasure).' },
    ],
  },

  // ── Engineering (WeldMerge) ───────────────────────────────────────────
  // Pull requests are mirrors of the git provider: their fields are read-only
  // here, but a member with a linked provider account can review and merge as
  // themselves. Connecting providers and choosing repositories is kept apart
  // from teams.
  objectPermissions('merge_issues', 'Issues (WeldMerge)'),
  {
    key: 'merge_pull_requests',
    label: 'Pull requests (WeldMerge)',
    permissions: [
      { key: 'merge_pull_requests:read', label: 'View pull requests' },
      {
        key: 'merge_pull_requests:review',
        label: 'Review pull requests',
        description: 'Approve, request changes and comment on the provider, as the member\'s own linked account.',
      },
      {
        key: 'merge_pull_requests:merge',
        label: 'Merge pull requests',
        description: 'Merge on the provider, as the member\'s own linked account.',
      },
    ],
  },
  {
    key: 'merge_releases',
    label: 'Releases (WeldMerge)',
    permissions: [
      { key: 'merge_releases:read', label: 'View releases' },
      {
        key: 'merge_releases:manage',
        label: 'Create, ship and publish releases',
        description: 'Includes generating release notes with AI (billed) and publishing them to WeldKnow and email.',
      },
    ],
  },
  {
    key: 'merge_teams',
    label: 'Teams, labels and cycles (WeldMerge)',
    permissions: [
      { key: 'merge_teams:read', label: 'View teams, labels and cycles' },
      { key: 'merge_teams:manage', label: 'Manage teams, labels and cycles' },
    ],
  },
  {
    key: 'merge_connections',
    label: 'Git providers and repositories (WeldMerge)',
    permissions: [
      { key: 'merge_connections:read', label: 'View connected git providers and repositories' },
      {
        key: 'merge_connections:manage',
        label: 'Connect git providers and choose repositories',
        description: 'Decides which repositories WeldMerge reads pull requests from.',
      },
    ],
  },
  // Security scanning: a findings list is a map of exploitable weaknesses, so
  // viewers get none of it (weldsuite-documentation/plans/weldmerge-security-scanning.md).
  {
    key: 'merge_security',
    label: 'Security scanning (WeldMerge)',
    permissions: [
      {
        key: 'merge_security:read',
        label: 'View security findings, scans and dependencies',
        description: 'Includes the SBOM export and asking AI to explain a finding (billed).',
      },
      {
        key: 'merge_security:triage',
        label: 'Triage security findings',
        description: 'Dismiss and reopen findings and create issues from them.',
      },
      {
        key: 'merge_security:manage',
        label: 'Manage security scanning',
        description: 'Turn scanning on per repository, start scans and change the security policy.',
      },
    ],
  },

  // ── Parcel ────────────────────────────────────────────────────────────
  objectPermissions('parcels',       'Parcels'),
  objectPermissions('carriers',      'Carriers',             ['read', 'create', 'update', 'delete', 'manage']),
  objectPermissions('boxes',         'Box Templates'),
  objectPermissions('returns',       'Returns'),
  objectPermissions('pickups',       'Pickups'),
  objectPermissions('webhooks',      'Webhooks',             ['read', 'create', 'update', 'delete', 'manage']),

  // ── Projects (WeldFlow) ───────────────────────────────────────────────
  // `projects:scope:all` is the cross-project god-view. Without it a user only
  // sees projects they manage (projectManagerId) or are an active member of —
  // see apps/workers/app-api/src/routes/projects GET /. Owners (`*`) and admins
  // (`weldflow:*` + explicit grant below) have it.
  // `projects:finance` opens the cost figures of project finance (budget,
  // actual, committed, forecast, earned value). Without it a member sees
  // percentages only; project managers see the figures of their own projects
  // regardless. Admins and owners have it; members and viewers do not.
  withPermissions(
    objectPermissions('projects',    'Projects',  ['read', 'create', 'update', 'delete'], { scopeAll: true }),
    [
      {
        key: 'projects:finance',
        label: 'See project finance figures',
        description: 'Budget, actual cost, committed spend, forecast and earned value of the projects this person can open. Without it they see percentages only. Project managers always see the figures of their own projects.',
      },
    ],
  ),
  objectPermissions('tasks',         'Tasks'),
  objectPermissions('milestones',    'Milestones'),
  objectPermissions('time',          'Time Entries'),
  objectPermissions('files',         'Files'),
  // WeldFlow workspace-level objects: they cross projects, so project
  // membership alone cannot guard them (design: weldflow-delivery-and-portfolio.md).
  // OWNER and ADMIN get them; MEMBER and VIEWER none until granted.
  {
    key: 'portfolio',
    label: 'Portfolio',
    permissions: [
      {
        key: 'portfolio:read',
        label: 'View the portfolio',
        description: 'Capacity, the roadmap and project intake across all projects. Task titles of projects the reader is not a member of stay hidden; only hours show.',
      },
      {
        key: 'portfolio:manage',
        label: 'Manage the portfolio',
        description: 'Edit the intake scoring model and the portfolio board, and book people for others.',
      },
    ],
  },
  {
    key: 'project_templates',
    label: 'Project templates',
    permissions: [
      {
        key: 'project_templates:manage',
        label: 'Manage project templates',
        description: 'Create, edit and share project templates. Using a shared template only needs Create projects.',
      },
    ],
  },

  // ── Mail / Chat / Social — share `messages`, `accounts`, `campaigns` ──
  objectPermissions('messages',      'Messages'),
  objectPermissions('templates',     'Templates'),
  objectPermissions('campaigns',     'Campaigns'),
  objectPermissions('channels',      'Channels'),
  objectPermissions('posts',         'Posts'),

  // ── Analytics: each app's Analytics overview (ADR EVT-023), per app ───
  objectPermissions('analytics',     'Analytics',            ['read']),

  // ── WeldInsights: the cross-app dashboard (ADR EVT-023) ───────────────
  // Its saved reports. `manage` changes and deletes other people's.
  objectPermissions('dashboards',    'Dashboards (WeldInsights)', ['read', 'create', 'update', 'delete', 'manage']),

  // ── WeldAds (paid advertising) ────────────────────────────────────────
  objectPermissions('ad_accounts',   'Ad Accounts',          ['read', 'update']),
  objectPermissions('ad_campaigns',  'Ad Campaigns',         ['read', 'create', 'update']),

  // ── Hosting (WeldHost) ────────────────────────────────────────────────
  objectPermissions('domains',       'Domains'),
  objectPermissions('dns',           'DNS Records'),
  objectPermissions('email',         'Email Forwarding'),
  objectPermissions('transfers',     'Domain Transfers'),

  // ── WeldConnect (workspace automation) ────────────────────────────────
  // Prefixed where needed so mail `templates` / shared objects don't collide.
  objectPermissions('workflows', 'Workflows'),
  objectPermissions('workflow-executions', 'Workflow Executions', ['read', 'update']),
  objectPermissions('workflow-templates', 'Workflow Templates'),
  objectPermissions('workflow-variables', 'Workflow Variables'),
  objectPermissions('workflow-webhooks', 'Workflow Webhooks'),
  // 'integrations' uses non-standard sub-keyed actions like
  // 'integrations:github:manage'. We surface the single known one;
  // future integrations should add new entries here.
  {
    key: 'integrations',
    label: 'Integrations',
    permissions: [
      {
        key: 'integrations:github:manage',
        label: 'Manage GitHub integration (install, disconnect, configure sync)',
      },
      { key: 'integrations:read', label: 'View integrations' },
      { key: 'integrations:create', label: 'Connect integrations' },
      { key: 'integrations:update', label: 'Edit integrations' },
      { key: 'integrations:delete', label: 'Disconnect integrations' },
    ],
  },

  // ── Drive ─────────────────────────────────────────────────────────────
  objectPermissions('folders',       'Folders'),

  // ── Calendar ──────────────────────────────────────────────────────────
  objectPermissions('events',        'Events',               ['read', 'create', 'update', 'delete'], { scopeAll: true }),
  objectPermissions('calendars',     'Calendars',            ['read', 'create', 'update', 'delete', 'manage'], { scopeAll: true }),
  objectPermissions('bookings',      'Bookings',             ['read', 'create', 'update', 'delete'], { scopeAll: true }),

  // ── Meet ──────────────────────────────────────────────────────────────
  objectPermissions('meetings',      'Meetings',             ['read', 'create', 'update', 'delete'], { scopeAll: true }),
  objectPermissions('sessions',      'Sessions'),
  objectPermissions('recordings',    'Recordings',           ['read', 'delete']),

  // ── WeldData (lead database) ──────────────────────────────────────────
  // `prospects` covers searching the external database and managing saved
  // leads + their lists. Converting a saved lead also requires the CRM
  // `people:create` / `companies:create` grants (enforced in the service).
  objectPermissions('prospects',     'Lead Database'),

  // ── WeldApps (user-created apps) ──────────────────────────────────────
  // `manage` covers installing/uninstalling apps and approving scope
  // grants; `develop` covers creating apps + deploying versions to the
  // authoring workspace; `publish` covers submitting to the public store.
  {
    key: 'weldapps',
    label: 'WeldApps',
    permissions: [
      { key: 'weldapps:read',    label: 'View user-created apps' },
      {
        key: 'weldapps:develop',
        label: 'Develop apps',
        description: 'Create user-created apps and deploy new versions to this workspace.',
      },
      {
        key: 'weldapps:publish',
        label: 'Publish apps to the public store',
        description: 'Submit apps for review and manage their public App Store listing.',
      },
      {
        key: 'weldapps:manage',
        label: 'Install & manage apps',
        description: 'Install/uninstall user-created apps and approve the API scopes they request.',
      },
    ],
  },

  // ── WeldAgent (workspace AI agents) ───────────────────────────────────
  // Distinct from helpdesk `agents` (human support roster). `use` covers
  // chatting with / manually running an agent; CRUD/manage covers the builder.
  {
    key: 'weldagent',
    label: 'WeldAgent',
    permissions: [
      { key: 'weldagent:read',   label: 'View workspace AI agents' },
      { key: 'weldagent:create', label: 'Create workspace AI agents' },
      { key: 'weldagent:update', label: 'Edit workspace AI agents' },
      { key: 'weldagent:delete', label: 'Delete workspace AI agents' },
      {
        key: 'weldagent:use',
        label: 'Chat with and run AI agents',
        description: 'Send messages to workspace agents and trigger manual runs. Tool actions are still limited by each agent’s own permission grants.',
      },
      {
        key: 'weldagent:manage',
        label: 'Manage AI agents',
        description: 'Full control over workspace AI agents, including activating event listeners and assigning platform permission grants.',
      },
    ],
  },

  // ── Agent computer (grants assigned to WeldAgents, not human roles) ───
  // Exposed via GET /api/weldagent/agents/grantable-permissions so builders
  // can unlock Cloudflare Sandbox / Browser Run tools on a bot.
  {
    key: 'computer',
    label: 'Agent computer',
    permissions: [
      {
        key: 'computer:use',
        label: 'Use workspace computer',
        description: 'Shell, files, and code interpreter on the workspace’s Cloudflare Sandbox.',
      },
      {
        key: 'browser:use',
        label: 'Use cloud browser',
        description: 'Navigate and automate pages with Cloudflare Browser Run.',
      },
    ],
  },

  // ── WeldPass (secret management) ──────────────────────────────────────
  // `read` lists keys and metadata only. Seeing a value needs `reveal`, so a
  // developer can manage the inventory without ever reading production
  // credentials. `sync` pushes an environment to Cloudflare/Vercel.
  {
    key: 'secrets',
    label: 'Secrets (WeldPass)',
    permissions: [
      { key: 'secrets:read',   label: 'View secret names and metadata' },
      {
        key: 'secrets:reveal',
        label: 'Reveal secret values',
        description: 'Decrypt and read stored values. Every reveal is written to the WeldPass audit trail.',
      },
      { key: 'secrets:create', label: 'Create secrets and vault projects' },
      { key: 'secrets:update', label: 'Edit secrets' },
      { key: 'secrets:delete', label: 'Delete secrets' },
      {
        key: 'secrets:sync',
        label: 'Sync secrets to deploy targets',
        description: 'Push a vault environment to Cloudflare Workers, Cloudflare Pages or Vercel.',
      },
      {
        key: 'secrets:manage',
        label: 'Manage vaults and provider credentials',
        description: 'Configure environments, sync targets, and the Cloudflare/Vercel API tokens WeldPass deploys with.',
      },
    ],
  },
  // ── WeldPass password manager ─────────────────────────────────────────
  // Deliberately thin. These decide who may use the password manager at all;
  // what someone can do inside a vault is their role *on that vault* (viewer,
  // editor, manager), not a workspace permission. `passwords:manage` is for
  // recovering a shared vault nobody manages any more — it does not open
  // anyone's personal vault, and reading a shared vault still takes joining it.
  {
    key: 'passwords',
    label: 'Passwords (WeldPass)',
    permissions: [
      {
        key: 'passwords:use',
        label: 'Use the password manager',
        description: 'A personal vault, plus the shared vaults this person is added to.',
      },
      { key: 'passwords:create', label: 'Create shared vaults' },
      {
        key: 'passwords:manage',
        label: 'Administer shared vaults',
        description:
          'See every shared vault and change who is in it. Does not open personal vaults; reading a shared vault still requires being a member, and joining one is recorded.',
      },
    ],
  },
  // ── WeldReach (cold email outreach) ───────────────────────────────────
  // Mailboxes cost money (a monthly Stripe line per inbox) and domains carry
  // the sender reputation, so `reach_mailboxes` writes are ADMIN by default.
  // The module itself is on request only: none of this works until WeldSuite
  // staff approve the workspace (weldsuite-documentation/plans/weldreach.md).
  objectPermissions('reach_campaigns', 'Outreach campaigns'),
  objectPermissions('reach_prospects', 'Outreach prospects'),
  {
    key: 'reach_inbox',
    label: 'Outreach replies',
    permissions: [
      { key: 'reach_inbox:read', label: 'View replies' },
      { key: 'reach_inbox:update', label: 'Label and handle replies' },
      { key: 'reach_inbox:reply', label: 'Answer replies', description: 'Send an answer from the outreach mailbox the prospect replied to.' },
    ],
  },
  {
    key: 'reach_mailboxes',
    label: 'Outreach mailboxes and domains',
    permissions: [
      { key: 'reach_mailboxes:read', label: 'View outreach mailboxes and domains' },
      {
        key: 'reach_mailboxes:create',
        label: 'Create outreach mailboxes and connect domains',
        description: 'Each mailbox is billed monthly to the workspace.',
      },
      { key: 'reach_mailboxes:update', label: 'Edit, pause and resume outreach mailboxes' },
      { key: 'reach_mailboxes:delete', label: 'Delete outreach mailboxes and disconnect domains' },
    ],
  },
  objectPermissions('reach_settings', 'Outreach settings', ['read', 'update']),
  // ── WeldBound (email marketing to people who opted in) ────────────────
  // Members write campaigns, templates and contacts; sending reaches every
  // subscriber at once and spends the workspace's sender reputation and its
  // `campaign_emails` allowance, so `bound_send` is OWNER/ADMIN by default
  // (weldsuite-documentation/plans/weldbound.md).
  objectPermissions('bound_campaigns', 'Marketing campaigns'),
  objectPermissions('bound_templates', 'Marketing templates'),
  objectPermissions('bound_contacts', 'Marketing contacts'),
  {
    key: 'bound_send',
    label: 'Marketing sending',
    permissions: [
      {
        key: 'bound_send:create',
        label: 'Send marketing campaigns',
        description: 'Schedule, send, pause, resume and cancel campaigns to every subscriber in their audience.',
      },
    ],
  },
  // Settings, topics, sending domains and publishable keys.
  objectPermissions('bound_settings', 'Marketing settings'),
  // ── WeldHR (employee operations + My HR) ──────────────────────────────
  // HR data is need-to-know: by default MEMBER gets only `employees:self` (My
  // HR, their own record) and VIEWER gets nothing. Approving and the team view
  // are for ADMIN or a custom role.
  // `employees:sensitive` is kept apart from `employees:read` (same idea as
  // secrets:read vs secrets:reveal) so a team lead can coach and schedule
  // without seeing pay, national ids or home addresses.
  {
    key: 'employees',
    label: 'Employees (WeldHR)',
    permissions: [
      { key: 'employees:read', label: 'View employees, teams and client assignments' },
      { key: 'employees:create', label: 'Add employees' },
      { key: 'employees:update', label: 'Edit employees, assignments and onboarding' },
      { key: 'employees:delete', label: 'Delete employees' },
      {
        key: 'employees:sensitive',
        label: 'View and edit sensitive employee data',
        description: 'Date of birth, national and tax ids, home address, emergency contact, bank details and pay. Every read is written to the WeldHR audit trail.',
      },
      {
        key: 'employees:manage',
        label: 'Manage WeldHR settings',
        description: 'Departments, checklist templates, evaluation forms, KPI definitions, leave types and what employees may do themselves in My HR.',
      },
      {
        key: 'employees:self',
        label: 'Use My HR',
        description: 'Their own employee record only: profile, leave, expense declarations, sick reports, attendance, onboarding tasks, coaching, evaluations, payslips, and their own tax and bank details. Requires being linked to an employee.',
      },
    ],
  },
  objectPermissions('attendance', 'Attendance', ['read', 'create', 'update', 'delete', 'approve']),
  objectPermissions('leave', 'Leave', ['read', 'create', 'update', 'delete', 'approve']),
  objectPermissions('declarations', 'Expense declarations', ['read', 'create', 'update', 'delete', 'approve']),
  // Sick reports are kept apart from leave: who is ill is not for everyone who
  // approves holidays. Employees report for themselves through employees:self.
  objectPermissions('absences', 'Sick reports'),
  objectPermissions('coaching', 'Coaching logs'),
  objectPermissions('evaluations', 'Evaluations and KPIs'),
  // Announcements from HR to employees (My HR and the WeldHR app). Employees
  // read the ones meant for them through employees:self.
  objectPermissions('announcements', 'Announcements'),
  // Payroll is kept apart from employees:sensitive: running pay is not the same
  // as reading national ids, and preparing a run is not approving it (four
  // eyes). Employees see their own payslips through employees:self.
  {
    key: 'payroll',
    label: 'Payroll (WeldHR)',
    permissions: [
      {
        key: 'payroll:read',
        label: 'View pay runs, payslips and filings',
        description: "Every employee's pay, payslips, totals and tax filings.",
      },
      {
        key: 'payroll:prepare',
        label: 'Prepare payroll',
        description: 'Compensation, pay components, tax settings and bank details; create and calculate pay runs.',
      },
      {
        key: 'payroll:approve',
        label: 'Approve and pay payroll',
        description: 'Approve calculated pay runs, download payment files and mark runs paid.',
      },
      {
        key: 'payroll:manage',
        label: 'Manage payroll settings and filings',
        description: 'Employers, pay schedules, the WeldBooks link, and submitting or recording tax filings.',
      },
    ],
  },
  // ── WeldObjects (user-defined custom objects) ─────────────────────────
  // Only the MODULE-level keys live here. The per-object keys
  // (`weldobjects:<slug>:read` etc.) are generated at runtime from the
  // tenant's `custom_objects` rows — see ./custom-objects.ts — and merged
  // into the role editor by GET /api/roles/permission-catalog.
  {
    key: 'weldobjects',
    label: 'WeldObjects',
    permissions: [
      { key: 'weldobjects:read', label: 'View custom objects' },
      {
        key: 'weldobjects:manage',
        label: 'Define & manage custom objects',
        description:
          'Create, edit and delete custom object types, their fields and their relationships. Deleting an object type deletes every record in it — grant this like a settings permission, not a data one.',
      },
    ],
  },
];

// ---------------------------------------------------------------------------
// System Role Definitions
//
// ADMIN / MEMBER / VIEWER are derived from the previous 3-segment role
// definitions via `migratePermissionKeys`. This guarantees semantic
// equivalence with the pre-refactor roles. OWNER stays `['*']`.
// ---------------------------------------------------------------------------

const LEGACY_ADMIN_PERMISSIONS: string[] = [
  // Settings
  'settings:general:read', 'settings:general:update',
  'settings:team:read', 'settings:team:create', 'settings:team:update', 'settings:team:delete',
  'team:invite_external',
  'settings:teams:read', 'settings:teams:create', 'settings:teams:update', 'settings:teams:delete',
  'settings:roles:read', 'settings:roles:create', 'settings:roles:update', 'settings:roles:delete',
  'settings:apikeys:read', 'settings:apikeys:create', 'settings:apikeys:delete',
  'settings:billing:read',
  'settings:working-hours:edit-self',
  // Single sign-on configuration (buying the add-on still takes billing:manage)
  'sso:read', 'sso:manage',
  // AI settings (EU and self-hosted editions): which providers, own keys
  'ai:manage',
  // Legal entities, including who sees which one
  'legal_entities:read', 'legal_entities:create', 'legal_entities:update', 'legal_entities:delete',
  'legal_entities:reveal', 'legal_entities:manage',
  // All app modules (full access)
  'weldcrm:*', 'weldstash:*', 'weldbooks:*',
  'welddesk:*', 'weldparcel:*', 'weldflow:*', 'weldmail:*', 'weldhost:*',
  'weldchat:*', 'weldconnect:*', 'welddrive:*', 'weldcalendar:*', 'weldmeet:*', 'weldsocial:*', 'weldads:*',
  // Cross-owner scope grants — admins see and edit all rows, not just their own
  'customers:scope:all', 'contacts:scope:all', 'leads:scope:all',
  'opportunities:scope:all', 'activities:scope:all',
  // Calendar + Meet cross-owner grants — admins see all calendars/events/meetings
  'calendars:scope:all', 'events:scope:all', 'bookings:scope:all', 'meetings:scope:all',
  // WeldFlow cross-project grant — admins see every project, not only their own.
  // (`weldflow:*` already covers this; listed explicitly so the model is clear.)
  'projects:scope:all',
  // WeldFlow finance figures, the portfolio (capacity, roadmap, intake) and
  // project templates. `weldflow:*` expands to the standard project actions
  // only, so these are listed; members and viewers get none of them.
  'projects:finance', 'portfolio:read', 'portfolio:manage', 'project_templates:manage',
  // Companies + People (new identity surfaces) — admin sees all
  'companies:read', 'companies:create', 'companies:update', 'companies:delete', 'companies:scope:all',
  'people:read', 'people:create', 'people:update', 'people:delete', 'people:scope:all',
  'lists:read', 'lists:create', 'lists:update', 'lists:delete',
  // WeldData (lead database)
  'prospects:read', 'prospects:create', 'prospects:update', 'prospects:delete',
  // WeldApps (user-created apps) — admins can build, publish, and install
  'weldapps:read', 'weldapps:develop', 'weldapps:publish', 'weldapps:manage',
  // WeldAgent (workspace AI agents) — admins fully manage
  'weldagent:read', 'weldagent:create', 'weldagent:update', 'weldagent:delete', 'weldagent:use', 'weldagent:manage',
  // WeldObjects — admins define object types AND get full cross-owner access
  // to every object's records. The `weldobjects:*:<action>` middle wildcard
  // matches any slug without matching the 2-segment `weldobjects:manage`.
  'weldobjects:read', 'weldobjects:manage',
  'weldobjects:*:read', 'weldobjects:*:create', 'weldobjects:*:update', 'weldobjects:*:delete',
  'weldobjects:*:scope:all',
  // WeldPass (secret management) — admins run the vaults
  'secrets:read', 'secrets:reveal', 'secrets:create', 'secrets:update',
  'secrets:delete', 'secrets:sync', 'secrets:manage',
  // WeldPass password manager — admins can also recover unmanaged shared vaults
  'passwords:use', 'passwords:create', 'passwords:manage',
  // WeldHR — admins run HR, including the sensitive block
  'employees:read', 'employees:create', 'employees:update', 'employees:delete',
  'employees:sensitive', 'employees:manage', 'employees:self',
  'attendance:read', 'attendance:create', 'attendance:update', 'attendance:delete', 'attendance:approve',
  'leave:read', 'leave:create', 'leave:update', 'leave:delete', 'leave:approve',
  'declarations:read', 'declarations:create', 'declarations:update', 'declarations:delete', 'declarations:approve',
  'absences:read', 'absences:create', 'absences:update', 'absences:delete',
  'coaching:read', 'coaching:create', 'coaching:update', 'coaching:delete',
  'evaluations:read', 'evaluations:create', 'evaluations:update', 'evaluations:delete',
  'announcements:read', 'announcements:create', 'announcements:update', 'announcements:delete',
  // WeldHR payroll
  'payroll:read', 'payroll:prepare', 'payroll:approve', 'payroll:manage',
  // WeldKnow — admins also see and fix every teamspace (knowledge:manage)
  'knowledge:read', 'knowledge:create', 'knowledge:update', 'knowledge:delete', 'knowledge:manage',
  // WeldSheets — admins also administer every spreadsheet's sharing (sheets:manage)
  'sheets:read', 'sheets:create', 'sheets:update', 'sheets:comment', 'sheets:delete', 'sheets:share', 'sheets:manage',
  // WeldDocs — admins also administer every document's sharing (docs:manage)
  'docs:read', 'docs:create', 'docs:update', 'docs:comment', 'docs:delete', 'docs:share', 'docs:manage',
  // WeldBoard — admins also administer every board's sharing (boards:manage)
  'boards:read', 'boards:create', 'boards:update', 'boards:comment', 'boards:delete', 'boards:share', 'boards:manage',
  // WeldSlides — admins also administer every deck's sharing and publications (presentations:manage)
  'presentations:read', 'presentations:create', 'presentations:update', 'presentations:comment',
  'presentations:delete', 'presentations:share', 'presentations:manage',
  // WeldPhotos — their own photos and what others share; an admin sees no more
  'photos:read', 'photos:create', 'photos:update', 'photos:delete',
  // WeldVPN — admins also run offices, gateways and everyone's devices (vpn:manage)
  'vpn:read', 'vpn:connect', 'vpn:manage',
  // WeldSign — admins also see every envelope and edit the settings (sign_envelopes:manage)
  'sign_envelopes:read', 'sign_envelopes:create', 'sign_envelopes:update', 'sign_envelopes:delete',
  'sign_envelopes:send', 'sign_envelopes:void', 'sign_envelopes:manage',
  'sign_templates:read', 'sign_templates:create', 'sign_templates:update', 'sign_templates:delete',
  // WeldForms — admins also see restricted forms and change themes and settings (forms:manage)
  'forms:read', 'forms:create', 'forms:update', 'forms:delete', 'forms:publish', 'forms:send', 'forms:manage',
  'form_responses:read', 'form_responses:export', 'form_responses:delete',
  // WeldPanel — admins also manage keys, privacy settings and usage, and erase users
  'panel_projects:read', 'panel_projects:create', 'panel_projects:update', 'panel_projects:delete', 'panel_projects:manage',
  'panel_reports:read', 'panel_reports:create', 'panel_reports:update', 'panel_reports:delete',
  'panel_recordings:read', 'panel_recordings:delete',
  'panel_people:read', 'panel_people:delete',
  // WeldMerge — admins also manage teams and connect git providers
  'merge_issues:read', 'merge_issues:create', 'merge_issues:update', 'merge_issues:delete',
  'merge_pull_requests:read', 'merge_pull_requests:review', 'merge_pull_requests:merge',
  'merge_releases:read', 'merge_releases:manage',
  'merge_teams:read', 'merge_teams:manage',
  'merge_connections:read', 'merge_connections:manage',
  'merge_security:read', 'merge_security:triage', 'merge_security:manage',
  // WeldReach — admins also run mailboxes (billed) and settings
  'reach_campaigns:read', 'reach_campaigns:create', 'reach_campaigns:update', 'reach_campaigns:delete',
  'reach_prospects:read', 'reach_prospects:create', 'reach_prospects:update', 'reach_prospects:delete',
  'reach_inbox:read', 'reach_inbox:update', 'reach_inbox:reply',
  'reach_mailboxes:read', 'reach_mailboxes:create', 'reach_mailboxes:update', 'reach_mailboxes:delete',
  'reach_settings:read', 'reach_settings:update',
  // WeldBound — admins also send campaigns and run the settings
  'bound_campaigns:read', 'bound_campaigns:create', 'bound_campaigns:update', 'bound_campaigns:delete',
  'bound_templates:read', 'bound_templates:create', 'bound_templates:update', 'bound_templates:delete',
  'bound_contacts:read', 'bound_contacts:create', 'bound_contacts:update', 'bound_contacts:delete',
  'bound_send:create',
  'bound_settings:read', 'bound_settings:create', 'bound_settings:update', 'bound_settings:delete',
  // WeldCommerce — its own objects; products, orders, companies and people
  // come with the lines above. Without these an admin can't open its settings.
  'categories:read', 'categories:create', 'categories:update', 'categories:delete',
  'discounts:read', 'discounts:create', 'discounts:update', 'discounts:delete',
  'commerce_settings:read', 'commerce_settings:update',
  'commerce_channels:read', 'commerce_channels:create', 'commerce_channels:update', 'commerce_channels:delete',
  'websites:read', 'websites:create', 'websites:update', 'websites:delete', 'websites:manage',
];

const LEGACY_MEMBER_PERMISSIONS: string[] = [
  // Settings (read-only)
  'settings:general:read', 'settings:team:read', 'settings:teams:read',
  'legal_entities:read',
  'settings:working-hours:edit-self',
  // WeldCRM
  'weldcrm:leads:read', 'weldcrm:leads:create', 'weldcrm:leads:update',
  'weldcrm:contacts:read', 'weldcrm:contacts:create', 'weldcrm:contacts:update',
  'weldcrm:opportunities:read', 'weldcrm:opportunities:create', 'weldcrm:opportunities:update',
  'weldcrm:activities:read', 'weldcrm:activities:create', 'weldcrm:activities:update',
  'weldcrm:pipelines:read',
  'weldcrm:quotes:read', 'weldcrm:quotes:create', 'weldcrm:quotes:update',
  // Companies + People (Companies/People refactor) — members get base CRUD
  // without scope:all (they can manage rows they own).
  'companies:read', 'companies:create', 'companies:update',
  'people:read', 'people:create', 'people:update',
  'lists:read', 'lists:create', 'lists:update',
  // WeldData (lead database) — members can search, save, and convert
  'prospects:read', 'prospects:create', 'prospects:update',
  // WeldStash
  'weldstash:products:read', 'weldstash:products:create', 'weldstash:products:update',
  'weldstash:inventory:read', 'weldstash:inventory:update',
  'weldstash:orders:read', 'weldstash:orders:create', 'weldstash:orders:update',
  'weldstash:purchase_orders:read', 'weldstash:purchase_orders:create', 'weldstash:purchase_orders:update',
  'weldstash:picklists:read', 'weldstash:picklists:create', 'weldstash:picklists:update',
  'weldstash:locations:read',
  'weldstash:warehouses:read',
  'weldstash:suppliers:read',
  // WeldBooks
  'weldbooks:invoices:read', 'weldbooks:invoices:create', 'weldbooks:invoices:update',
  'weldbooks:bills:read', 'weldbooks:bills:create', 'weldbooks:bills:update',
  'weldbooks:journal:read',
  'weldbooks:accounts:read',
  'weldbooks:banking:read',
  'weldbooks:suppliers:read', 'weldbooks:suppliers:create', 'weldbooks:suppliers:update',
  'weldbooks:customers:read', 'weldbooks:customers:create', 'weldbooks:customers:update',
  'weldbooks:reports:read',
  // WeldDesk
  'welddesk:tickets:read', 'welddesk:tickets:create', 'welddesk:tickets:update',
  'welddesk:conversations:read', 'welddesk:conversations:create', 'welddesk:conversations:update',
  'welddesk:problems:read', 'welddesk:problems:create', 'welddesk:problems:update',
  'welddesk:articles:read',
  'welddesk:agents:read',
  'welddesk:departments:read',
  'welddesk:slas:read',
  'welddesk:settings:read',
  // WeldParcel
  'weldparcel:orders:read', 'weldparcel:orders:create', 'weldparcel:orders:update',
  'weldparcel:parcels:read', 'weldparcel:parcels:create', 'weldparcel:parcels:update',
  'weldparcel:carriers:read',
  'weldparcel:boxes:read',
  'weldparcel:returns:read', 'weldparcel:returns:create', 'weldparcel:returns:update',
  'weldparcel:pickups:read', 'weldparcel:pickups:create',
  // WeldFlow
  'weldflow:projects:read', 'weldflow:projects:create', 'weldflow:projects:update',
  'weldflow:tasks:read', 'weldflow:tasks:create', 'weldflow:tasks:update',
  'weldflow:milestones:read', 'weldflow:milestones:create', 'weldflow:milestones:update',
  // `time:delete` is the one delete grant members get in WeldFlow: DELETE
  // /api/time-entries/:id is owner-scoped (`eq(t.userId, callerId)`), so this
  // only ever lets a member remove their own entry — never a colleague's.
  'weldflow:time:read', 'weldflow:time:create', 'weldflow:time:update', 'weldflow:time:delete',
  'weldflow:files:read', 'weldflow:files:create',
  // WeldMail
  'weldmail:accounts:read',
  'weldmail:messages:read', 'weldmail:messages:create', 'weldmail:messages:update', 'weldmail:messages:delete',
  'weldmail:templates:read',
  // WeldHost
  'weldhost:domains:read',
  'weldhost:dns:read',
  'weldhost:email:read',
  // WeldChat
  'weldchat:channels:read', 'weldchat:channels:create',
  'weldchat:messages:read', 'weldchat:messages:create', 'weldchat:messages:update', 'weldchat:messages:delete',
  'weldchat:settings:read',
  // WeldMeet
  'weldmeet:meetings:read', 'weldmeet:meetings:create', 'weldmeet:meetings:update',
  'weldmeet:sessions:read', 'weldmeet:sessions:create',
  'weldmeet:recordings:read',
  // WeldConnect (workspace automation)
  'weldconnect:workflows:read', 'weldconnect:workflows:create', 'weldconnect:workflows:update', 'weldconnect:workflows:delete',
  'weldconnect:workflow-executions:read', 'weldconnect:workflow-executions:update',
  'weldconnect:workflow-templates:read', 'weldconnect:workflow-templates:create', 'weldconnect:workflow-templates:update',
  'weldconnect:workflow-variables:read', 'weldconnect:workflow-variables:create', 'weldconnect:workflow-variables:update',
  'weldconnect:workflow-webhooks:read', 'weldconnect:workflow-webhooks:create', 'weldconnect:workflow-webhooks:update',
  'weldconnect:integrations:read', 'weldconnect:integrations:create', 'weldconnect:integrations:update',
  // WeldDrive
  'welddrive:files:read', 'welddrive:files:create', 'welddrive:files:update',
  'welddrive:folders:read', 'welddrive:folders:create', 'welddrive:folders:update',
  // WeldCalendar
  'weldcalendar:events:read', 'weldcalendar:events:create', 'weldcalendar:events:update',
  'weldcalendar:calendars:read',
  'weldcalendar:bookings:read', 'weldcalendar:bookings:create', 'weldcalendar:bookings:update',
  // WeldSocial
  'weldsocial:accounts:read',
  'weldsocial:posts:read', 'weldsocial:posts:create', 'weldsocial:posts:update',
  'weldsocial:campaigns:read',
  'weldsocial:analytics:read',
  'weldads:ad_accounts:read', 'weldads:ad_accounts:update',
  'weldads:ad_campaigns:read', 'weldads:ad_campaigns:create', 'weldads:ad_campaigns:update',
  // WeldApps (user-created apps) — members can use installed apps
  'weldapps:read',
  // WeldAgent — members can view and use agents (not create/manage)
  'weldagent:read', 'weldagent:use',
  // WeldObjects — members manage records in any object, but only the ones they
  // own (no scope:all) and they cannot change object definitions (no manage).
  'weldobjects:read',
  'weldobjects:*:read', 'weldobjects:*:create', 'weldobjects:*:update',
  // WeldPass password manager — unlike developer secrets, every member gets a
  // personal vault and can start a shared one. Access inside a vault is by
  // membership, so this grants nothing over anyone else's passwords.
  'passwords:use', 'passwords:create',
  // WeldKnow — teamspace membership decides which pages a member reads and
  // edits, so these only open the app; they grant nothing inside a teamspace.
  'knowledge:read', 'knowledge:create', 'knowledge:update', 'knowledge:delete',
  // WeldSheets — a sheet's own sharing decides who edits it; these open the app.
  'sheets:read', 'sheets:create', 'sheets:update', 'sheets:comment', 'sheets:delete', 'sheets:share',
  // WeldDocs — a document's own sharing decides who edits it; these open the app.
  'docs:read', 'docs:create', 'docs:update', 'docs:comment', 'docs:delete', 'docs:share',
  // WeldBoard — a board's own sharing (or its project) decides who edits it; these open the app.
  'boards:read', 'boards:create', 'boards:update', 'boards:comment', 'boards:delete', 'boards:share',
  // WeldSlides — a deck's WeldDrive sharing decides who edits it; these open the app.
  'presentations:read', 'presentations:create', 'presentations:update', 'presentations:comment',
  'presentations:delete', 'presentations:share',
  // WeldPhotos — their own photos and the albums shared with them
  'photos:read', 'photos:create', 'photos:update', 'photos:delete',
  // WeldVPN — connect their own devices to the offices opened to them
  'vpn:read', 'vpn:connect',
  // WeldSign — send and track their own signature requests; shared templates are read-only
  'sign_envelopes:read', 'sign_envelopes:create', 'sign_envelopes:update', 'sign_envelopes:delete',
  'sign_envelopes:send', 'sign_envelopes:void',
  'sign_templates:read',
  // WeldForms — build, share and read results; restricted forms and settings are not theirs
  'forms:read', 'forms:create', 'forms:update', 'forms:delete', 'forms:publish', 'forms:send',
  'form_responses:read', 'form_responses:export', 'form_responses:delete',
  // WeldPanel — build their own reports and watch recordings; projects are read-only
  'panel_projects:read',
  'panel_reports:read', 'panel_reports:create', 'panel_reports:update', 'panel_reports:delete',
  'panel_recordings:read', 'panel_people:read',
  // WeldMerge — work on issues and see pull requests; teams and providers are read-only
  'merge_issues:read', 'merge_issues:create', 'merge_issues:update',
  'merge_pull_requests:read', 'merge_pull_requests:review', 'merge_pull_requests:merge',
  'merge_releases:read', 'merge_teams:read', 'merge_connections:read',
  // WeldMerge security — see and triage findings; the policy is admins'
  'merge_security:read', 'merge_security:triage',
  // WeldHR — My HR only: their own leave, expenses, sick reports, attendance
  // and payslips. Nobody else's records, no approving. Still needs the WeldHR
  // app assigned and a linked employee record.
  'employees:self',
  // WeldReach — run campaigns and answer replies; mailboxes and settings are read-only
  'reach_campaigns:read', 'reach_campaigns:create', 'reach_campaigns:update', 'reach_campaigns:delete',
  'reach_prospects:read', 'reach_prospects:create', 'reach_prospects:update', 'reach_prospects:delete',
  'reach_inbox:read', 'reach_inbox:update', 'reach_inbox:reply',
  'reach_mailboxes:read', 'reach_settings:read',
  // WeldBound — write campaigns, templates and contacts; sending, deleting and
  // changing the settings are for admins
  'bound_campaigns:read', 'bound_campaigns:create', 'bound_campaigns:update',
  'bound_templates:read', 'bound_templates:create', 'bound_templates:update',
  'bound_contacts:read', 'bound_contacts:create', 'bound_contacts:update',
  'bound_settings:read',
  // WeldCommerce — keep the catalogue's categories; discount codes, sales
  // channels (and their keys) and the settings are read-only
  'categories:read', 'categories:create', 'categories:update',
  'discounts:read', 'commerce_channels:read', 'commerce_settings:read',
  // The online store: edit content and pages; publishing, domains and
  // visibility stay with admins
  'websites:read', 'websites:create', 'websites:update',
];

const LEGACY_VIEWER_PERMISSIONS: string[] = [
  'settings:general:read', 'settings:team:read', 'settings:teams:read',
  'legal_entities:read',
  'weldcrm:*:read', 'weldstash:*:read', 'weldbooks:*:read',
  'welddesk:*:read', 'weldparcel:*:read', 'weldflow:*:read', 'weldmail:*:read',
  'weldhost:*:read', 'weldchat:*:read', 'weldconnect:*:read', 'welddrive:*:read',
  'weldcalendar:*:read', 'weldmeet:*:read', 'weldsocial:*:read',
  'weldads:ad_accounts:read', 'weldads:ad_campaigns:read',
  // WeldData (lead database) — read-only
  'prospects:read',
  // WeldApps (user-created apps) — read-only
  'weldapps:read',
  // WeldAgent — view-only
  'weldagent:read',
  // WeldObjects — read-only, own records only
  'weldobjects:read', 'weldobjects:*:read',
  // WeldKnow — read-only
  'knowledge:read',
  // WeldSheets — read-only
  'sheets:read',
  // WeldDocs — read-only
  'docs:read',
  // WeldBoard — read-only
  'boards:read',
  // WeldSlides — read-only
  'presentations:read',
  // WeldPhotos — read-only: albums shared with them
  'photos:read',
  // WeldSign — read-only: only requests they are a recipient of, and templates
  'sign_envelopes:read', 'sign_templates:read',
  // WeldForms — read-only, results included
  'forms:read', 'form_responses:read',
  // WeldPanel — shared reports and dashboards only; no recordings or profiles
  'panel_projects:read', 'panel_reports:read',
  // WeldMerge — read-only, and no security findings
  'merge_issues:read', 'merge_pull_requests:read', 'merge_releases:read', 'merge_teams:read', 'merge_connections:read',
  // WeldReach — read-only
  'reach_campaigns:read', 'reach_prospects:read', 'reach_inbox:read', 'reach_mailboxes:read',
  // WeldBound — read-only
  'bound_campaigns:read', 'bound_templates:read', 'bound_contacts:read', 'bound_settings:read',
  // WeldCommerce — read-only
  'categories:read', 'discounts:read', 'commerce_channels:read', 'commerce_settings:read',
  'websites:read',
];

/**
 * The records whose read opens an app's Analytics overview
 * (`<app>:analytics:read`, ADR EVT-023): a system role reads the overview of
 * every app where it can read one of them. The overview's numbers count only
 * the records the caller can already see, so the grant shows nothing new.
 */
export const ANALYTICS_MAIN_OBJECTS: Readonly<Record<string, readonly string[]>> = {
  weldcrm: ['companies', 'people', 'contacts', 'leads', 'opportunities'],
  weldcommerce: ['orders', 'products'],
  weldstash: ['products', 'inventory', 'orders', 'picklists'],
  weldbooks: ['invoices', 'bills', 'journal'],
  welddesk: ['tickets', 'conversations'],
  weldflow: ['projects', 'tasks'],
  weldmail: ['messages'],
  weldchat: ['messages', 'channels'],
  weldmeet: ['meetings'],
  weldcalendar: ['events', 'bookings'],
  weldcall: ['telephony', 'activities'],
  weldconnect: ['workflows', 'workflow-executions'],
  weldsocial: ['posts', 'campaigns'],
  weldads: ['ad_campaigns'],
  weldknow: ['knowledge'],
  welddata: ['prospects'],
  weldsign: ['sign_envelopes'],
  weldforms: ['forms', 'form_responses'],
  weldmerge: ['merge_pull_requests', 'merge_issues'],
  weldreach: ['reach_campaigns'],
  weldbound: ['bound_campaigns'],
  // People's records, not their own (`employees:self`): HR's numbers are for
  // those who run HR.
  weldhr: ['employees'],
};

/**
 * A system role's grants with `<app>:analytics:read` for each app whose main
 * records ({@link ANALYTICS_MAIN_OBJECTS}) it reads. The unqualified
 * `analytics:read` the migration map makes of WeldSocial's grant is dropped:
 * while LEGACY_UNQUALIFIED_GRANTS holds it would open every app's overview,
 * WeldHR's included.
 */
function withAppAnalytics(permissions: string[]): string[] {
  const granted = permissions.filter((key) => key !== 'analytics:read');
  const subject = { permissions: granted };
  const analytics = Object.entries(ANALYTICS_MAIN_OBJECTS)
    .filter(([app, objects]) => objects.some((object) => hasAppPermission(subject, `${object}:read`, app)))
    .map(([app]) => `${app}:analytics:read`);
  return [...granted, ...analytics];
}

/**
 * Every system role opens WeldInsights' dashboard and saved reports
 * (`weldinsights:dashboards:read`): they hold no numbers of their own, and show
 * an app's numbers only where the caller holds that app's `<app>:analytics:read`
 * and the app is installed. The app itself is still installed from the App
 * Store. A member also makes reports of their own; changing other people's is
 * `manage`, which admins hold.
 */
const INSIGHTS_VIEWER: readonly string[] = ['weldinsights:dashboards:read'];
const INSIGHTS_MEMBER: readonly string[] = [
  ...INSIGHTS_VIEWER,
  'weldinsights:dashboards:create',
  'weldinsights:dashboards:update',
  'weldinsights:dashboards:delete',
];
const INSIGHTS_ADMIN: readonly string[] = [...INSIGHTS_MEMBER, 'weldinsights:dashboards:manage'];

export const SYSTEM_ROLES: Record<string, SystemRoleDefinition> = {
  OWNER: {
    name: 'Owner',
    description: 'Full access to all workspace settings and data',
    isSystem: true,
    permissions: ['*'],
  },
  ADMIN: {
    name: 'Admin',
    description: 'Can manage team members, roles, and most settings',
    isSystem: true,
    permissions: [...withAppAnalytics(migratePermissionKeys(LEGACY_ADMIN_PERMISSIONS)), ...INSIGHTS_ADMIN],
  },
  MEMBER: {
    name: 'Member',
    description: 'Standard access to assigned apps and features',
    isSystem: true,
    permissions: [...withAppAnalytics(migratePermissionKeys(LEGACY_MEMBER_PERMISSIONS)), ...INSIGHTS_MEMBER],
  },
  VIEWER: {
    name: 'Viewer',
    description: 'Read-only access to workspace data',
    isSystem: true,
    permissions: [...withAppAnalytics(migratePermissionKeys(LEGACY_VIEWER_PERMISSIONS)), ...INSIGHTS_VIEWER],
  },
};

/**
 * What a `roles` row grants. Each workspace seeds the system roles as rows
 * (Owner/Admin/Member/Viewer), and the invite dialog assigns them by id, so
 * most members point at one. Those rows can't be edited, which means their
 * stored copy only ever lags behind grants added here after the workspace was
 * seeded (WeldKnow's `knowledge` keys, for one) — answer them from the code.
 */
export function getRoleRowPermissions(role: {
  isSystem: boolean;
  name: string;
  permissions: unknown;
}): string[] {
  const systemRole = role.isSystem ? SYSTEM_ROLES[role.name.toUpperCase()] : undefined;
  if (systemRole) return [...systemRole.permissions];
  return (role.permissions as string[] | null) ?? [];
}

/**
 * The complete access of a workspace member with `memberType = 'EMPLOYEE'`:
 * My HR (their own employee record), WeldChat, and the workspace basics the
 * shell and chat need (name/logo, the team directory for mentions). The
 * resolver uses this instead of the member's role, teams and per-member
 * extras, so an Employee member can't be widened by accident; to give
 * someone more, invite them as a team member instead.
 */
export const EMPLOYEE_MEMBER_PERMISSIONS: string[] = migratePermissionKeys([
  'settings:general:read', 'settings:team:read',
  'employees:self',
  'weldchat:channels:read', 'weldchat:channels:create',
  'weldchat:messages:read', 'weldchat:messages:create', 'weldchat:messages:update', 'weldchat:messages:delete',
  'weldchat:settings:read',
]);

// ---------------------------------------------------------------------------
// Flat permission catalog (alternative format, keyed by object key)
// ---------------------------------------------------------------------------

export const PERMISSION_CATALOG = {
  objects: PERMISSION_CATALOG_OBJECTS.map((object) => ({
    object: object.key,
    objectName: object.label,
    permissions: object.permissions.map((p) => ({
      code: p.key,
      name: p.label,
      description: p.description,
      action: p.key.split(':').slice(1).join(':') || 'read',
      isGranted: false,
    })),
  })),
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Get all concrete permission keys from the catalog. */
export function getAllPermissionKeys(): string[] {
  const keys: string[] = [];
  for (const object of PERMISSION_CATALOG_OBJECTS) {
    for (const permission of object.permissions) {
      keys.push(permission.key);
    }
  }
  return keys;
}

/**
 * Map of route prefix → old app permission prefix.
 *
 * Retained for legacy callers that still use the old app-based grouping
 * (e.g. routing / sidebar code that hasn't moved to the per-object model
 * yet). New code should rely on `APP_TO_OBJECTS` from migration-map.ts
 * combined with `hasAnyObjectAccess()` instead.
 *
 * @deprecated will be removed once all consumers migrate to object-based
 * gating.
 */
export const ROUTE_TO_APP: Record<string, string> = {
  crm: 'weldcrm',
  wms: 'weldstash',
  accounting: 'weldbooks',
  helpdesk: 'welddesk',
  parcel: 'weldparcel',
  projects: 'weldflow',
  mail: 'weldmail',
  host: 'weldhost',
  chat: 'weldchat',
  task: 'weldconnect',
  drive: 'welddrive',
  calendar: 'weldcalendar',
  meet: 'weldmeet',
  social: 'weldsocial',
};
