import { z } from 'zod';
import { checkVatNumber } from './vat-number';
import { workspaceSlugSchema } from './workspace-slug';

// ============================================================================
// Workspace settings — name + slug mutations for the active workspace.
//
// Ported from core-api's `workspace.ts` schemas. These back two endpoints on
// the app-api `/api/workspace-settings` surface:
//   - PUT  /name   (owner OR admin)  → updateWorkspaceNameInput
//   - POST /slug   (owner only)      → updateWorkspaceSlugInput
//
// Both sync the change to the Clerk organization; a slug change additionally
// rewrites the help-center subdomain and invalidates the WORKSPACE_CACHE KV.
// ============================================================================

// The slug rules (format and reserved names) live in ./workspace-slug.
export { SLUG_REGEX, isReservedWorkspaceSlug } from './workspace-slug';

export const updateWorkspaceSlugInput = z.object({
  slug: workspaceSlugSchema,
});

export type UpdateWorkspaceSlugInput = z.infer<typeof updateWorkspaceSlugInput>;

export interface WorkspaceSlugUpdated {
  id: string;
  slug: string;
  previousSlug: string;
}

export const updateWorkspaceNameInput = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Name is required')
    .max(255, 'Name must be at most 255 characters'),
});

export type UpdateWorkspaceNameInput = z.infer<typeof updateWorkspaceNameInput>;

export interface WorkspaceNameUpdated {
  id: string;
  name: string;
}

// ============================================================================
// Workspace deletion — owner-only, irreversible.
//
//   GET    /deletion-status — what deleting the workspace would destroy
//   DELETE /                — permanently delete the active workspace
//
// The caller confirms by typing the workspace slug (guards against deleting
// the wrong workspace). Deletion cascades through the Clerk
// `organization.deleted` webhook (workspace soft-delete + Neon teardown); any
// active Stripe subscription is cancelled first so the owner isn't billed for
// a workspace that no longer exists.
// ============================================================================

export const deleteWorkspaceInput = z.object({
  /** Must equal the workspace slug — verified server-side. */
  confirmation: z.string().min(1),
});

export type DeleteWorkspaceInput = z.infer<typeof deleteWorkspaceInput>;

export interface WorkspaceDeletionStatus {
  workspaceId: string;
  name: string;
  slug: string;
  /** Active members that will lose access when the workspace is deleted. */
  memberCount: number;
  /** True when a paid Stripe subscription will be cancelled on delete. */
  hasActiveSubscription: boolean;
}

export interface DeleteWorkspaceResult {
  deleted: boolean;
}

// ============================================================================
// Workspace settings blob — the `workspace_settings` business record.
//
//   GET /  — read the singleton row (null when never saved)
//   PUT /  — upsert it
//
// Ported from api-worker `GET|PUT /settings/workspace`. The PUT additionally
// fans out to the master `digest_schedules.timezone` and the Stripe customer
// record when any billing-relevant field is present.
//
// The object is STRICT: a key the table has no column for is a 400, never a
// 200 that stores nothing (the Billing dialog once posted
// `{ settings: { business } }` and was told it had saved). Lengths follow the
// column widths in packages/core/db/src/schema/workspace-settings.ts, and the
// VAT number is checked against `country` with the shared `checkVatNumber`
// (./vat-number.ts) the platform forms use too. The authoritative column
// mapping is `WRITABLE_BLOB_FIELDS` in
// apps/workers/app-api/src/services/workspace-settings.ts.
// ============================================================================

/** Optional text column: a string up to `max`, or null to clear it. */
const optionalText = (max: number) => z.string().max(max).nullable().optional();

export const updateWorkspaceSettingsInput = z
  .object({
    // Localisation defaults.
    timezone: z.string().optional(),
    currency: z.string().optional(),
    language: z.string().optional(),
    dateFormat: z.string().optional(),
    timeFormat: z.string().optional(),
    theme: z.string().optional(),

    // Business information.
    legalName: optionalText(255),
    tradingName: optionalText(255),
    contactFirstName: optionalText(255),
    contactLastName: optionalText(255),
    // Empty string clears it like null does; anything else must be an address.
    email: z
      .union([z.literal(''), z.string().trim().max(255).email('Invalid email address')])
      .nullable()
      .optional(),
    phone: optionalText(30),

    // Address.
    addressLine1: optionalText(255),
    addressLine2: optionalText(255),
    city: optionalText(100),
    state: optionalText(100),
    postalCode: optionalText(20),
    country: optionalText(100),

    // Tax / registration. The VAT format is checked in the refinement below.
    vatNumber: optionalText(50),
    registrationNumber: optionalText(50),

    // Branding.
    logoUrl: optionalText(500),
    websiteUrl: optionalText(500),
    primaryColor: optionalText(20),
    accentColor: optionalText(20),

    // Extensible JSON bag (printnode integration settings live here).
    customSettings: z.record(z.string(), z.unknown()).nullable().optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (!data.vatNumber) return;
    const check = checkVatNumber(data.vatNumber, data.country);
    if (check.valid) return;
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['vatNumber'],
      message: check.example
        ? `Not a valid VAT number for ${check.prefix}. Example: ${check.example}`
        : 'Not a valid VAT / tax ID: use letters and digits only',
    });
  });

export type UpdateWorkspaceSettingsInput = z.infer<typeof updateWorkspaceSettingsInput>;

// ============================================================================
// Response schemas: what the routes above answer, for clients and the
// conformance suite (packages/core/worker-kit/src/testing/conformance-schemas.ts).
// ============================================================================

export const workspaceNameUpdatedSchema = z.object({ id: z.string(), name: z.string() });

export const workspaceSlugUpdatedSchema = z.object({
  id: z.string(),
  slug: z.string(),
  previousSlug: z.string(),
});

export const workspaceDeletionStatusSchema = z.object({
  workspaceId: z.string(),
  name: z.string(),
  slug: z.string(),
  memberCount: z.number().int(),
  hasActiveSubscription: z.boolean(),
});

export const deleteWorkspaceResultSchema = z.object({ deleted: z.boolean() });

const nullableText = z.string().nullable();

/**
 * A `workspace_settings` row (GET / and PUT /). Before the first save GET
 * answers {@link workspaceBusinessProfileSchema} when the workspace has a
 * default legal entity, and null when it has none.
 */
export const workspaceSettingsSchema = z.object({
  id: z.string(),
  theme: nullableText,
  timezone: nullableText,
  currency: nullableText,
  language: nullableText,
  dateFormat: nullableText,
  timeFormat: nullableText,
  legalName: nullableText,
  tradingName: nullableText,
  contactFirstName: nullableText,
  contactLastName: nullableText,
  email: nullableText,
  phone: nullableText,
  addressLine1: nullableText,
  addressLine2: nullableText,
  city: nullableText,
  state: nullableText,
  postalCode: nullableText,
  country: nullableText,
  vatNumber: nullableText,
  registrationNumber: nullableText,
  logoUrl: nullableText,
  websiteUrl: nullableText,
  primaryColor: nullableText,
  accentColor: nullableText,
  emailNotificationsEnabled: z.boolean(),
  pushNotificationsEnabled: z.boolean(),
  features: z.record(z.string(), z.unknown()).nullable(),
  stripeCustomerId: nullableText,
  stripeSubscriptionId: nullableText,
  customSettings: z.record(z.string(), z.unknown()).nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  deletedAt: nullableText,
});

export type WorkspaceSettingsRow = z.infer<typeof workspaceSettingsSchema>;

/**
 * GET / before the first save, when a default legal entity exists: that
 * entity's business fields, so the form shows them and its first save keeps
 * them (TASK-1464). There is no settings row yet, so no id or preferences.
 */
export const workspaceBusinessProfileSchema = workspaceSettingsSchema
  .pick({
    legalName: true,
    tradingName: true,
    contactFirstName: true,
    contactLastName: true,
    email: true,
    phone: true,
    addressLine1: true,
    addressLine2: true,
    city: true,
    state: true,
    postalCode: true,
    country: true,
    vatNumber: true,
    registrationNumber: true,
    logoUrl: true,
    websiteUrl: true,
    primaryColor: true,
    accentColor: true,
  })
  .strict();

/** What GET / answers: the row, the default entity's profile before the first save, or null. */
export const workspaceSettingsReadSchema = z.union([workspaceSettingsSchema, workspaceBusinessProfileSchema]).nullable();
