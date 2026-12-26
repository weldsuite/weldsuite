import { z } from 'zod';
import type { AppAccessStatus } from './reach';

// ============================================================================
// App catalog — the first-party App Store. Its listings are code
// (`@weldsuite/permissions/app-store`), not rows: the Rust backend reads them
// from `rust/catalogs/app-store.json`.
//
// Ported from the mobile-api-worker surface (`/v1/apps` catalog browse +
// `/v1/workspace` POST/DELETE `/apps` install/uninstall). Served by app-api
// at `/api/app-catalog`:
//
//   GET    /              — published apps + per-workspace isInstalled
//   GET    /categories    — distinct catalog categories
//   GET    /:code         — single app detail + installation info
//   POST   /:code/install — install (OWNER/ADMIN only)
//   DELETE /:code/install — uninstall / soft delete (OWNER/ADMIN only)
//
// The `:code` param accepts legacy mobile app codes (`helpdesk`, `mail`),
// and the catalog `code` field in GET / and GET /:code responses is
// translated back to those legacy codes (matching the mobile-api-worker
// original, so repointed mobile clients' legacy-code comparisons keep
// working). Install responses carry the canonical DB `appCode`.
//
// GET / and GET /:code accept `?codes=canonical` to opt out of that
// back-translation and receive the raw DB code (`welddesk`, `weldmail`) —
// used by the platform App Store, which is keyed on the canonical codes.
// ============================================================================

/** Optional body for POST /:code/install — app-specific settings JSON. */
export const installCatalogAppSchema = z.object({
  settings: z.record(z.string(), z.any()).optional(),
});

export type InstallCatalogAppInput = z.infer<typeof installCatalogAppSchema>;

/** Catalog list/detail item as returned by GET / and GET /:code. */
export interface CatalogAppItem {
  id: string;
  code: string;
  name: string;
  description: string;
  icon: string;
  category: string;
  path: string;
  overview: string | null;
  features: string[];
  howItWorks: { title: string; description: string }[];
  version: string | null;
  provider: string | null;
  isInstalled: boolean;
  /** Store-listing fields (parity with api-worker GET /settings/available-apps). */
  verified: boolean;
  releasedAt: string | Date | null;
  websiteUrl: string | null;
  documentationUrl: string | null;
  contactUrl: string | null;
  /** The gallery's pictures, in order: paths on the platform's own origin. */
  screenshots: { url: string; altText: string }[];
  /**
   * On request only (WeldReach first): the store shows "Request access" instead
   * of Install, and install answers 403 APP_ACCESS_REQUIRED until staff approve
   * the workspace. Always sent by app-api; optional here for older fixtures.
   */
  requiresApproval?: boolean;
  /**
   * This workspace's access to the app, sent only when `requiresApproval`:
   * `'none'` before it ever asked, otherwise the status of its request.
   * File or read the request via `createAppAccessApi` (`/:code/access-request`).
   */
  accessStatus?: AppAccessStatus | 'none';
  /** False when the workspace's plan leaves the app out: install answers 403 APP_NOT_IN_PLAN. */
  includedInPlan?: boolean;
  /** The first plan on sale that has the app, sent when `includedInPlan` is false. */
  availableFrom?: { slug: string; name: string } | null;
  /** False for a business app in a workspace for private people: the App Store leaves it out. */
  isListed?: boolean;
}

/** Installation metadata attached to GET /:code when installed. */
export interface CatalogAppInstallation {
  id: string;
  installedAt: string | Date | null;
  settings: Record<string, unknown> | null;
}

// The same shapes as Zod schemas, for checking responses (the conformance
// suite validates the Rust backend's answers with them).

const accessStatusOrNone = z.enum(['requested', 'approved', 'rejected', 'suspended', 'revoked', 'none']);

export const catalogAppItemSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  description: z.string(),
  icon: z.string(),
  category: z.string(),
  path: z.string(),
  overview: z.string().nullable(),
  features: z.array(z.string()),
  howItWorks: z.array(z.object({ title: z.string(), description: z.string() })),
  version: z.string().nullable(),
  provider: z.string().nullable(),
  isInstalled: z.boolean(),
  verified: z.boolean(),
  releasedAt: z.string().nullable(),
  websiteUrl: z.string().nullable(),
  documentationUrl: z.string().nullable(),
  contactUrl: z.string().nullable(),
  screenshots: z.array(z.object({ url: z.string(), altText: z.string() })),
  requiresApproval: z.boolean().optional(),
  accessStatus: accessStatusOrNone.optional(),
  includedInPlan: z.boolean().optional(),
  availableFrom: z.object({ slug: z.string(), name: z.string() }).nullable().optional(),
  isListed: z.boolean().optional(),
});

/** GET /: the catalog, not paginated. */
export const catalogAppListSchema = z.array(catalogAppItemSchema);

/** GET /categories and GET /beta. */
export const catalogCodesSchema = z.array(z.string());

export const catalogAppInstallationSchema = z.object({
  id: z.string(),
  installedAt: z.string().nullable(),
  settings: z.record(z.string(), z.unknown()).nullable(),
});

/** GET /:code. */
export const catalogAppDetailSchema = catalogAppItemSchema.extend({
  installation: catalogAppInstallationSchema.nullable(),
});

/** POST /:code/install. */
export const installedCatalogAppSchema = z.object({
  id: z.string(),
  appCode: z.string(),
  isActive: z.boolean(),
  displayOrder: z.number().int().nullable(),
  settings: z.record(z.string(), z.unknown()).nullable(),
  installedAt: z.string().nullable(),
});

// ============================================================================
// App store, workspace side — /api/appstore (app-api routes/appstore).
// ============================================================================

/** GET /api/appstore/my-apps: the app codes actively assigned to the caller. */
export const myAppCodesSchema = z.array(z.string());

/** GET /api/appstore/installed-apps: a whole `workspace_installed_apps` row. */
export const workspaceInstalledAppSchema = z.object({
  id: z.string(),
  appCode: z.string(),
  isActive: z.boolean(),
  displayOrder: z.number().int().nullable(),
  appType: z.string(),
  userAppId: z.string().nullable(),
  grantedScopes: z.array(z.string()).nullable(),
  settings: z.record(z.string(), z.unknown()).nullable(),
  installedAt: z.string().nullable(),
  installedBy: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  deletedAt: z.string().nullable(),
});

/** GET /api/appstore/can-manage-apps. */
export const canManageAppsSchema = z.object({ canManage: z.boolean() });

/** POST /api/appstore/apps/:appCode/assign-all-members: the canonical code and how many members it reached. */
export const assignAllMembersResultSchema = z.object({
  appCode: z.string(),
  assignedCount: z.number().int(),
});

export type WorkspaceInstalledApp = z.infer<typeof workspaceInstalledAppSchema>;
export type AssignAllMembersResult = z.infer<typeof assignAllMembersResultSchema>;
