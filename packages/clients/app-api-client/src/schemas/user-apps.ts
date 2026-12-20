import { z } from 'zod';

/**
 * WeldApps — user-created apps.
 *
 * The manifest (`weldapp.json`) is authored by the weld CLI (or the
 * in-platform builder) and validated here on every upload. The same schema
 * is embedded in @weldsuite/cli so agents get identical validation offline.
 */

export const userAppCodeSchema = z
  .string()
  .min(3)
  .max(50)
  .regex(/^[a-z][a-z0-9-]*$/, 'lowercase letters, digits and dashes, starting with a letter');

/** True when `icon` stores a public logo image URL (vs a Lucide name / emoji). */
export function isUserAppLogoUrl(value: string | null | undefined): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  return (
    /^https?:\/\//i.test(trimmed) ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('data:image/')
  );
}

/**
 * App mark: short Lucide name / emoji, or a public logo URL from the developer portal.
 */
export const userAppIconSchema = z
  .string()
  .max(2000)
  .refine(
    (value) => {
      const trimmed = value.trim();
      if (!trimmed) return false;
      if (isUserAppLogoUrl(trimmed)) return true;
      // Lucide / emoji-style marks stay short.
      return trimmed.length <= 50;
    },
    { message: 'icon must be a short Lucide name or a public logo URL' },
  );

/**
 * An image the app ships in its bundle, named by its path there
 * (`icon.svg`, `assets/icon.png`): PNG, JPEG, WebP or SVG, at most 512 KB.
 * Mirrors `bundle_icon_path` in `rust/crates/apps-domain/src/icon.rs`.
 */
export function isUserAppBundleIconPath(value: string | null | undefined): boolean {
  if (!value) return false;
  const path = value.trim();
  return (
    path.length <= 255 &&
    /^(?:[a-z0-9_-][a-z0-9._-]*\/)*[a-z0-9_-][a-z0-9._-]*\.(?:png|jpe?g|webp|svg)$/i.test(path)
  );
}

/**
 * The manifest's `icon`: what `userAppIconSchema` takes, or an image in the
 * bundle. Once that version is live, the app's `icon` holds the URL the
 * image is served at (`/public/user-apps/<code>/_icon/<version id>`).
 */
export const userAppManifestIconSchema = z
  .string()
  .max(2000)
  .refine(
    (value) => {
      const trimmed = value.trim();
      if (!trimmed) return false;
      if (isUserAppLogoUrl(trimmed) || isUserAppBundleIconPath(trimmed)) return true;
      return trimmed.length <= 50;
    },
    {
      message:
        'icon must be a short Lucide name, an image in the bundle (such as icon.svg) or a public logo URL',
    },
  );

const scopeSchema = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-z][a-z0-9_-]*:(\*|[a-z][a-z0-9_:-]*)$|^\*$/, 'scope must look like resource:action, resource:* or *');

export const agentToolActionSchema = z.object({
  type: z.enum(['storage.list', 'storage.create', 'storage.update', 'storage.delete', 'api.request']),
  /** Storage collection the tool operates on (storage.* actions). */
  collection: z.string().max(100).optional(),
  /** HTTP method + external-api path (api.request actions). */
  method: z.enum(['GET', 'POST', 'PATCH', 'PUT', 'DELETE']).optional(),
  path: z.string().max(500).optional(),
});

export const agentToolSchema = z.object({
  name: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z][a-z0-9_]*$/, 'lowercase snake_case'),
  description: z.string().min(1).max(1000),
  /** JSON Schema for the tool input. */
  parameters: z.record(z.string(), z.unknown()).optional(),
  action: agentToolActionSchema,
});

/**
 * Sidebar items declared by the app. The platform host renders these in the
 * same UnifiedModuleSidebar chrome as first-party modules — apps do not build
 * their own sidebar UI.
 *
 * `path` is app-relative (`/` or `/products`) and maps to `/apps/{code}{path}`.
 */
export const userAppNavigationItemSchema = z.object({
  id: z
    .string()
    .min(1)
    .max(50)
    .regex(/^[a-z][a-z0-9_-]*$/, 'lowercase letters, digits, dashes, underscores'),
  label: z.string().min(1).max(100),
  path: z
    .string()
    .min(1)
    .max(100)
    .regex(/^\/(?:[a-z0-9][a-z0-9/_-]*)?$/i, 'app-relative path starting with /'),
  icon: z.string().max(50).optional(),
  /** Platform permission key (`object:action`). Omit to always show. */
  permission: z.string().max(100).optional(),
  /** Sidebar group label. Defaults to "General" on the host. */
  group: z.string().max(100).optional(),
});

// ---------------------------------------------------------------------------
// Lifecycle webhook URL safety (write-time Zod + dispatch-time fetch)
// ---------------------------------------------------------------------------

const BLOCKED_WEBHOOK_HOSTNAMES = new Set([
  'localhost',
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'kubernetes.default',
  'kubernetes.default.svc',
  'kubernetes.default.svc.cluster.local',
]);

function isBlockedWebhookHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (!host) return true;
  if (BLOCKED_WEBHOOK_HOSTNAMES.has(host)) return true;
  if (host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return true;

  // Reject literal IPs (loopback / private / link-local / metadata / public).
  // Lifecycle webhooks must use a DNS hostname; dispatch uses redirect:'manual'.
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return true;
  if (host.includes(':')) return true;

  return false;
}

/**
 * True when `raw` is safe to use as an app lifecycle webhook destination.
 * Requires public https, no credentials, DNS hostnames only (no IP literals),
 * and rejects loopback / metadata / .local / .internal hosts.
 */
export function isSafeAppLifecycleWebhookUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    return !isBlockedWebhookHostname(parsed.hostname);
  } catch {
    return false;
  }
}

export const appLifecycleWebhookUrlSchema = z
  .string()
  .url()
  .max(2000)
  .refine(isSafeAppLifecycleWebhookUrl, {
    message:
      'webhookUrl must be a public https URL with a DNS hostname (no private, link-local, loopback, metadata, or IP-literal hosts)',
  });

/** The records an app may add custom fields to: the types Settings → Custom fields offers. */
export const APP_CUSTOM_FIELD_ENTITY_TYPES = [
  'company',
  'person',
  'opportunity',
  'conversation',
  'task',
  'project',
  'employee',
] as const;

/**
 * The field types an app may declare: those that need no workspace-specific
 * configuration (not `file`, `user_ref` or `entity_ref`).
 */
export const APP_CUSTOM_FIELD_TYPES = [
  'text',
  'textarea',
  'number',
  'date',
  'boolean',
  'single_select',
  'multi_select',
  'url',
  'email',
  'phone',
  'currency',
  'rating',
] as const;

/** `<entityType>.<slug>`: how an install or a consent approves a declared field. */
export function userAppCustomFieldKey(field: { entityType: string; slug: string }): string {
  return `${field.entityType}.${field.slug}`;
}

const isSelectFieldType = (fieldType: string) =>
  fieldType === 'single_select' || fieldType === 'multi_select';

/**
 * A custom field the app needs (`customFields[]`). Installing the app, or an
 * admin approving an update, creates it in the workspace unless a field with
 * its entity type and slug is already there; an app never changes or removes
 * a field.
 */
export const userAppCustomFieldSchema = z
  .object({
    entityType: z.enum(APP_CUSTOM_FIELD_ENTITY_TYPES),
    slug: z
      .string()
      .min(1)
      .max(100)
      .regex(/^[a-z][a-z0-9_]*$/, 'lowercase snake_case'),
    name: z.string().min(1).max(100),
    description: z.string().max(500).optional(),
    fieldType: z.enum(APP_CUSTOM_FIELD_TYPES),
    options: z
      .array(
        z.object({
          label: z.string().min(1).max(100),
          value: z.string().min(1).max(100),
          color: z.string().max(30).optional(),
        }),
      )
      .max(100)
      .optional(),
    required: z.boolean().optional(),
    group: z.string().max(100).optional(),
    sortOrder: z.number().int().min(0).max(10000).optional(),
  })
  .refine(
    (field) =>
      !isSelectFieldType(field.fieldType) ||
      (field.options ?? []).some((option) => option.label.trim() && option.value.trim()),
    { message: 'a select field needs at least one option', path: ['options'] },
  );

const userAppCustomFieldListSchema = z
  .array(userAppCustomFieldSchema)
  .max(50)
  .refine((fields) => new Set(fields.map(userAppCustomFieldKey)).size === fields.length, {
    message: 'each entityType and slug may be declared once',
  });

export type UserAppCustomField = z.infer<typeof userAppCustomFieldSchema>;

export const userAppManifestSchema = z.object({
  code: userAppCodeSchema,
  name: z.string().min(1).max(100),
  description: z.string().max(2000).optional(),
  icon: userAppManifestIconSchema.optional(),
  category: z.string().max(50).optional(),
  version: z
    .string()
    .max(20)
    .regex(/^\d+\.\d+\.\d+$/, 'semver (e.g. 1.0.0)'),
  entrypoint: z.string().max(255).optional(),
  scopes: z.array(scopeSchema).max(50).default([]),
  collections: z
    .array(
      z.object({
        name: z
          .string()
          .min(1)
          .max(100)
          .regex(/^[a-z][a-z0-9_-]*$/, 'lowercase letters, digits, dashes, underscores'),
        description: z.string().max(500).optional(),
      }),
    )
    .max(50)
    .optional(),
  agentTools: z.array(agentToolSchema).max(50).optional(),
  /**
   * Module sidebar items. The platform renders these; the app only declares
   * them. Max 50.
   */
  navigation: z.array(userAppNavigationItemSchema).max(50).optional(),
  /** Custom fields the app needs; the admin approves them with the install. Max 50. */
  customFields: userAppCustomFieldListSchema.optional(),
  pricing: z
    .object({
      type: z.enum(['free', 'subscription']),
      monthlyPrice: z.number().min(0).max(10000).optional(),
      currency: z.string().length(3).optional(),
    })
    .optional(),
  websiteUrl: z.string().url().max(2000).optional(),
  privacyUrl: z.string().url().max(2000).optional(),
  screenshots: z.array(z.string().url().max(2000)).max(8).optional(),
  webhookUrl: appLifecycleWebhookUrlSchema.optional(),
  /** Reserved — v1 renders on the web platform only. */
  mobile: z.boolean().optional(),
});

export type UserAppManifestInput = z.infer<typeof userAppManifestSchema>;

// ---------------------------------------------------------------------------
// Management API (app-api /api/user-apps)
// ---------------------------------------------------------------------------

export const createUserAppSchema = z.object({
  code: userAppCodeSchema,
  name: z.string().min(1).max(100),
  description: z.string().max(2000).optional(),
  icon: userAppIconSchema.optional(),
  category: z.string().max(50).optional(),
  websiteUrl: z.string().url().max(2000).optional(),
  privacyUrl: z.string().url().max(2000).optional(),
  screenshots: z.array(z.string().url().max(2000)).max(8).optional(),
  webhookUrl: appLifecycleWebhookUrlSchema.optional(),
});

export const updateUserAppSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  description: z.string().max(2000).optional(),
  icon: userAppIconSchema.optional(),
  category: z.string().max(50).optional(),
  isActive: z.boolean().optional(),
  websiteUrl: z.string().url().max(2000).nullable().optional(),
  privacyUrl: z.string().url().max(2000).nullable().optional(),
  screenshots: z.array(z.string().url().max(2000)).max(8).optional(),
  webhookUrl: appLifecycleWebhookUrlSchema.nullable().optional(),
});

/** Register or heartbeat a per-developer preview URL (`weld app dev`). */
export const upsertUserAppDevSessionSchema = z.object({
  url: z.string().url().max(2000),
  /**
   * Clerk user id that should see the preview in the platform iframe.
   * Required when the caller is a workspace API key (no user on the session).
   *
   * Security: a preview URL is code the platform loads into that user's own
   * session, so app-api only ever returns a session to the developer it belongs
   * to (their own row, authoring workspace, `weldapps:develop`), and the
   * platform pins the frame to the exact registered origin. app-api's own PUT
   * ignores this field (it registers for the signed-in user); an API surface that
   * honours it for another user should restrict it to developers of the workspace.
   */
  userId: z.string().min(1).max(255).optional(),
});

/** The branch a Git connection deploys from when none is given. */
export const DEFAULT_GIT_BRANCH = 'main';
/** The workflow file a Git connection trusts when none is given: the one `weld app init` writes. */
export const DEFAULT_GIT_WORKFLOW = 'deploy-weld-app.yml';

const GIT_REPOSITORY = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;
const GIT_WORKFLOW = /^[A-Za-z0-9._-]+\.ya?ml$/;
// eslint-disable-next-line no-control-regex -- git refuses control characters in branch names
const GIT_BRANCH_FORBIDDEN = /[\u0000-\u001f\u007f ~^:?*[\\]/;

/** `owner/name` of a GitHub repository. */
export function isGitRepository(text: string): boolean {
  if (!GIT_REPOSITORY.test(text)) return false;
  const name = text.slice(text.indexOf('/') + 1);
  return name !== '.' && name !== '..';
}

/** A workflow file name in `.github/workflows`. */
export function isGitWorkflow(name: string): boolean {
  return GIT_WORKFLOW.test(name);
}

/**
 * What someone pastes for a repository, as `owner/name`: a GitHub URL or a
 * clone address loses its host and `.git`.
 */
export function normalizeGitRepository(text: string): string {
  let repository = text.trim();
  while (repository.endsWith('/')) repository = repository.slice(0, -1);
  return repository
    .replace(/^(?:https?:\/\/)?(?:www\.)?github\.com[/:]/i, '')
    .replace(/^git@github\.com:/i, '')
    .replace(/\.git$/i, '');
}

/** A branch name `git check-ref-format --branch` accepts. */
export function isGitBranch(name: string): boolean {
  return (
    name.length > 0 &&
    !/^[-/.]/.test(name) &&
    !/[/.]$/.test(name) &&
    !name.endsWith('.lock') &&
    !name.includes('..') &&
    !name.includes('//') &&
    !name.includes('/.') &&
    !name.includes('@{') &&
    name !== '@' &&
    !GIT_BRANCH_FORBIDDEN.test(name)
  );
}

/**
 * Connect a GitHub repository to an app (`PUT /api/user-apps/:id/git`): a
 * run of its workflow file on its branch deploys versions with GitHub's OIDC
 * token, no API key.
 */
export const connectUserAppGitSchema = z.object({
  repository: z.string().min(3).max(200).refine(isGitRepository, 'a GitHub repository as owner/name'),
  branch: z.string().min(1).max(255).refine(isGitBranch, 'a branch name').optional(),
  workflow: z
    .string()
    .min(6)
    .max(255)
    .refine(isGitWorkflow, 'a workflow file name, such as deploy-weld-app.yml')
    .optional(),
});

/** Submit an app for public-store review. */
export const submitUserAppSchema = z.object({
  notes: z.string().max(2000).optional(),
});

/** Review decision (platform staff). */
export const reviewUserAppSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  notes: z.string().max(2000).optional(),
});

/** Create a version: manifest + uploaded files manifest-of-files. Files are
 *  uploaded as multipart alongside this JSON payload. */
export const createUserAppVersionSchema = z.object({
  manifest: userAppManifestSchema,
  changelog: z.string().max(5000).optional(),
});

export const installUserAppSchema = z.object({
  /** Scopes the admin consents to — must cover the manifest's requested scopes. */
  grantedScopes: z.array(scopeSchema).max(50).default([]),
  /** The declared custom fields (`<entityType>.<slug>`): must cover all the manifest declares. */
  approvedCustomFields: z.array(z.string().min(1).max(200)).max(50).optional(),
});

export const consentUserAppScopesSchema = z.object({
  /** Pending scopes being approved after an update requested new ones. */
  approvedScopes: z.array(scopeSchema).max(50),
  /** Declared custom fields (`<entityType>.<slug>`) to add now; existing ones are left alone. */
  approvedCustomFields: z.array(z.string().min(1).max(200)).max(50).optional(),
});

// ---------------------------------------------------------------------------
// App storage (external-api /v1/app-storage)
// ---------------------------------------------------------------------------

export const appRecordCreateSchema = z.object({
  data: z.record(z.string(), z.unknown()),
});

export const appRecordUpdateSchema = z.object({
  data: z.record(z.string(), z.unknown()),
});

export const appRecordListQuerySchema = z.object({
  limit: z.coerce.number<number>().int().min(1).max(100).optional(),
  cursor: z.string().optional(),
  /** jsonb containment filter, e.g. {"status":"open"} (JSON-encoded). */
  filter: z.string().optional(),
});

export const appKvSetSchema = z.object({
  value: z.unknown(),
});

// ---------------------------------------------------------------------------
// Preview URL allowlist (`weld app dev`)
// ---------------------------------------------------------------------------

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

function hostnameAllowed(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (LOOPBACK_HOSTS.has(host)) return true;
  return (
    host.endsWith('.trycloudflare.com') ||
    host.endsWith('.ngrok-free.app') ||
    host.endsWith('.ngrok.app') ||
    host.endsWith('.ngrok.io') ||
    host.endsWith('.pages.dev')
  );
}

/**
 * True when `raw` may be REGISTERED as a preview URL: loopback (http or https)
 * and a short list of HTTPS tunnel / preview hosts. Anyone can host on those
 * tunnel hosts, so registration alone never makes the platform load one: the
 * platform host renders a tunnel only when its origin is exactly the one stored
 * on the signed-in developer's own dev session (apps/web/platform/app/weldapps/
 * host/preview.ts mirrors this list).
 */
export function isAllowedDevSessionUrl(raw: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.username || parsed.password) return false;
  const host = parsed.hostname.toLowerCase();
  const loopback = LOOPBACK_HOSTS.has(host);
  if (parsed.protocol === 'http:') return loopback;
  if (parsed.protocol !== 'https:') return false;
  return hostnameAllowed(host);
}

/** How long a preview session stays valid without a CLI heartbeat. */
export const DEV_SESSION_TTL_MS = 5 * 60 * 1000;

// ---------------------------------------------------------------------------
// Responses (app-api /api/user-apps): the master rows as Drizzle returns them
// ---------------------------------------------------------------------------

const scopeListSchema = z.array(z.string());
const jsonObjectSchema = z.record(z.string(), z.unknown());

/** A `user_apps` row. */
export const userAppSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  icon: z.string(),
  category: z.string(),
  ownerWorkspaceId: z.string(),
  createdBy: z.string(),
  publisherType: z.string(),
  visibility: z.enum(['private', 'public']),
  reviewStatus: z.enum(['draft', 'submitted', 'approved', 'rejected']),
  reviewNotes: z.string().nullable(),
  reviewedBy: z.string().nullable(),
  reviewedAt: z.string().nullable(),
  currentVersionId: z.string().nullable(),
  manifest: jsonObjectSchema.nullable(),
  requestedScopes: scopeListSchema.nullable(),
  pricingType: z.enum(['free', 'subscription']),
  /** `numeric`, as a string ("9.99"). */
  priceMonthly: z.string().nullable(),
  currency: z.string(),
  platformFeePercent: z.number().int(),
  stripeProductId: z.string().nullable(),
  stripePriceId: z.string().nullable(),
  websiteUrl: z.string().nullable(),
  privacyUrl: z.string().nullable(),
  screenshots: z.array(z.string()).nullable(),
  webhookUrl: z.string().nullable(),
  installCount: z.number().int(),
  isActive: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
  deletedAt: z.string().nullable(),
  gitRepository: z.string().nullable(),
  gitBranch: z.string().nullable(),
  gitWorkflow: z.string().nullable(),
  gitRepositoryId: z.string().nullable(),
  gitConnectedBy: z.string().nullable(),
  gitConnectedAt: z.string().nullable(),
});

/** An app as the store lists it: no lifecycle webhook, Stripe ids or repository, plus this workspace's install state. */
export const userAppStoreListingSchema = userAppSchema
  .omit({
    webhookUrl: true,
    stripeProductId: true,
    stripePriceId: true,
    gitRepository: true,
    gitBranch: true,
    gitWorkflow: true,
    gitRepositoryId: true,
    gitConnectedBy: true,
    gitConnectedAt: true,
  })
  .extend({
    isInstalled: z.boolean(),
    pendingScopes: scopeListSchema.nullable(),
    /** An installed app's declared custom fields the workspace doesn't have yet. */
    pendingCustomFields: z.array(userAppCustomFieldSchema),
  });

/** A `user_app_versions` row. */
export const userAppVersionSchema = z.object({
  id: z.string(),
  appId: z.string(),
  version: z.string(),
  manifest: jsonObjectSchema.nullable(),
  requestedScopes: scopeListSchema.nullable(),
  bundleKey: z.string(),
  entrypoint: z.string(),
  bundleSize: z.number().int(),
  fileCount: z.number().int(),
  status: z.enum(['draft', 'published', 'superseded', 'rejected']),
  changelog: z.string().nullable(),
  createdBy: z.string(),
  publishedAt: z.string().nullable(),
  createdAt: z.string(),
  gitCommit: z.string().nullable(),
});

/** A `user_app_installs` row (a workspace's consent grant). */
export const userAppInstallSchema = z.object({
  id: z.string(),
  appId: z.string(),
  workspaceId: z.string(),
  status: z.enum(['active', 'revoked']),
  grantedScopes: scopeListSchema.nullable(),
  pendingScopes: scopeListSchema.nullable(),
  installedBy: z.string(),
  installedAt: z.string(),
  revokedAt: z.string().nullable(),
  stripeSubscriptionId: z.string().nullable(),
  subscriptionStatus: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

/** `POST /api/user-apps/:id/install`: the grant and the install token, shown once. */
export const userAppInstallResultSchema = z.object({
  install: userAppInstallSchema,
  token: z.string(),
});

/** `GET /api/user-apps/installed`: the tenant's install row with the app's sidenav fields. */
export const installedUserAppSchema = z.object({
  id: z.string(),
  appCode: z.string(),
  isActive: z.boolean(),
  displayOrder: z.number().int().nullable(),
  appType: z.string(),
  userAppId: z.string().nullable(),
  grantedScopes: scopeListSchema.nullable(),
  settings: jsonObjectSchema.nullable(),
  installedAt: z.string().nullable(),
  installedBy: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  deletedAt: z.string().nullable(),
  app: z.object({
    id: z.string(),
    code: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    icon: z.string(),
    category: z.string(),
    manifest: jsonObjectSchema.nullable(),
    currentVersionId: z.string().nullable(),
    publisherType: z.string(),
  }),
});

/** `GET /api/user-apps/developer-account`: the Stripe Connect payout account, or null. */
export const appDeveloperAccountSchema = z
  .object({
    id: z.string(),
    workspaceId: z.string(),
    stripeConnectAccountId: z.string().nullable(),
    payoutsEnabled: z.boolean(),
    onboardedAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .nullable();

/** `POST /api/user-apps/code/:code/session-token` (bridge protocol 1). */
export const userAppSessionTokenSchema = z.object({
  token: z.string(),
  expiresAt: z.string().nullable(),
  apiBaseUrl: z.string(),
});

/** `POST /api/user-apps/code/:code/bundle-url`: the plain or signed bundle path. */
export const userAppBundleUrlSchema = z.object({
  path: z.string(),
  signed: z.boolean(),
  expiresAt: z.string().nullable(),
});

/** `GET|PUT /api/user-apps/code/:code/dev-session`: the caller's preview session. */
export const userAppDevSessionViewSchema = z.object({
  url: z.string(),
  origin: z.string(),
  expiresAt: z.string(),
});

/** `GET /api/user-apps/:id/oauth-client`. */
export const userAppOauthClientSchema = z.object({
  clientId: z.string(),
  createdAt: z.string(),
});

/** `POST /api/user-apps/:id/oauth-client`: the secret is shown once. */
export const userAppOauthClientSecretSchema = z.object({
  clientId: z.string(),
  clientSecret: z.string(),
});
