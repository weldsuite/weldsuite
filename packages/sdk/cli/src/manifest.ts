import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { CliError } from './api.js';

/**
 * weldapp.json manifest schema.
 *
 * SYNC WARNING: this is a copy of `userAppManifestSchema` in
 * `packages/clients/app-api-client/src/schemas/user-apps.ts` — the server validates
 * uploads against that schema. Any change there MUST be mirrored here (and
 * vice versa) so `weld app deploy` gives identical validation offline.
 */

export const appCodeSchema = z
  .string()
  .min(3)
  .max(50)
  .regex(/^[a-z][a-z0-9-]*$/, 'lowercase letters, digits and dashes, starting with a letter');

/** Mirror of `isUserAppLogoUrl` in app-api-client schemas/user-apps. */
export function isLogoUrl(value: string): boolean {
  const trimmed = value.trim();
  return /^https?:\/\//i.test(trimmed) || trimmed.startsWith('/') || trimmed.startsWith('data:image/');
}

/** The largest icon image an app may ship (`MAX_BUNDLE_ICON_BYTES` on the server). */
export const MAX_BUNDLE_ICON_BYTES = 512 * 1024;

/**
 * Mirror of `isUserAppBundleIconPath`: an image the app ships in its bundle,
 * named by its path there (`icon.svg`, `assets/icon.png`).
 */
export function isBundleIconPath(value: string): boolean {
  const path = value.trim();
  return path.length <= 255 && /^(?:[a-z0-9_-][a-z0-9._-]*\/)*[a-z0-9_-][a-z0-9._-]*\.(?:png|jpe?g|webp|svg)$/i.test(path);
}

/**
 * Mirror of `userAppManifestIconSchema`: a Lucide icon name, an image in the
 * bundle (PNG, JPEG, WebP or SVG, at most 512 KB) or a public logo URL.
 */
export const iconSchema = z
  .string()
  .max(2000)
  .refine(
    (value) => {
      const trimmed = value.trim();
      if (!trimmed) return false;
      if (isLogoUrl(trimmed) || isBundleIconPath(trimmed)) return true;
      return trimmed.length <= 50;
    },
    { message: 'icon must be a short Lucide name, an image in the bundle (such as icon.svg) or a public logo URL' },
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
 * same module sidebar chrome as first-party apps — do not build a sidebar UI.
 *
 * `path` is app-relative (`/` or `/products`) and maps to `/apps/{code}{path}`.
 */
export const navigationItemSchema = z.object({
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
  permission: z.string().max(100).optional(),
  group: z.string().max(100).optional(),
});

/** Mirror of `isSafeAppLifecycleWebhookUrl` in app-api-client schemas/user-apps. */
function isSafeAppLifecycleWebhookUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
    if (!host) return false;
    if (
      host === 'localhost' ||
      host === 'metadata' ||
      host === 'metadata.google.internal' ||
      host === 'metadata.goog' ||
      host === 'kubernetes.default' ||
      host === 'kubernetes.default.svc' ||
      host === 'kubernetes.default.svc.cluster.local' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      return false;
    }
    if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':')) return false;
    return true;
  } catch {
    return false;
  }
}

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
export function customFieldKey(field: { entityType: string; slug: string }): string {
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
export const customFieldSchema = z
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

const customFieldListSchema = z
  .array(customFieldSchema)
  .max(50)
  .refine((fields) => new Set(fields.map(customFieldKey)).size === fields.length, {
    message: 'each entityType and slug may be declared once',
  });

export const manifestSchema = z.object({
  code: appCodeSchema,
  name: z.string().min(1).max(100),
  description: z.string().max(2000).optional(),
  icon: iconSchema.optional(),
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
  /** Module sidebar items rendered by the platform host. Max 50. */
  navigation: z.array(navigationItemSchema).max(50).optional(),
  /** Custom fields the app needs; the admin approves them with the install. Max 50. */
  customFields: customFieldListSchema.optional(),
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
  webhookUrl: z
    .string()
    .url()
    .max(2000)
    .refine(isSafeAppLifecycleWebhookUrl, {
      message:
        'webhookUrl must be a public https URL with a DNS hostname (no private, link-local, loopback, metadata, or IP-literal hosts)',
    })
    .optional(),
  /** Reserved — v1 renders on the web platform only. */
  mobile: z.boolean().optional(),
});

export type Manifest = z.infer<typeof manifestSchema>;

/** Read and validate `weldapp.json` from `dir`, with friendly errors. */
export async function loadManifest(dir: string = process.cwd()): Promise<Manifest> {
  const manifestPath = join(dir, 'weldapp.json');

  let raw: string;
  try {
    raw = await readFile(manifestPath, 'utf8');
  } catch {
    throw new CliError(
      `No weldapp.json found in ${dir}.\nRun \`weld app init\` to scaffold an app, or cd into your app directory.`,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    throw new CliError(`weldapp.json is not valid JSON: ${detail}`);
  }

  const result = manifestSchema.safeParse(parsed);
  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `  - ${issue.path.length > 0 ? issue.path.join('.') : '(root)'}: ${issue.message}`)
      .join('\n');
    throw new CliError(`weldapp.json failed validation:\n${issues}`);
  }
  return result.data;
}
