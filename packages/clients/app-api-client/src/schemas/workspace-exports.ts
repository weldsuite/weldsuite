/**
 * Workspace data export (`/api/workspace-exports`): the owner downloads every
 * record and file of the workspace as one ZIP (tab-separated tables described
 * by `manifest.json`, plus the files). The export is built in the background,
 * kept for 7 days and then removed.
 */

import { z } from 'zod';

export const WORKSPACE_EXPORT_STATUSES = ['pending', 'running', 'ready', 'failed', 'expired'] as const;
export type WorkspaceExportStatus = (typeof WORKSPACE_EXPORT_STATUSES)[number];

export const workspaceExportStatusSchema = z.enum(WORKSPACE_EXPORT_STATUSES);

export const workspaceExportSchema = z.object({
  /** `wsexp_…` */
  id: z.string(),
  status: workspaceExportStatusSchema,
  /** User id of the owner who asked for it. */
  requestedBy: z.string(),
  requestedByName: z.string().nullable(),
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  /** Set when ready: 7 days after completion. */
  expiresAt: z.string().nullable(),
  /** Set when ready. */
  tables: z.number().nullable(),
  rows: z.number().nullable(),
  files: z.number().nullable(),
  /** Size of the archive's contents. */
  bytes: z.number().nullable(),
  /** Short message when failed. */
  error: z.string().nullable(),
});
export type WorkspaceExport = z.infer<typeof workspaceExportSchema>;

export const workspaceExportListResponseSchema = z.object({ data: z.array(workspaceExportSchema) });
export const workspaceExportResponseSchema = z.object({ data: workspaceExportSchema });

/** A short-lived link (about 15 minutes) to stream the ZIP. */
export const workspaceExportDownloadSchema = z.object({
  /** Server-relative, like `/public/workspace-exports/<token>`. */
  path: z.string(),
  expiresAt: z.string(),
});
export type WorkspaceExportDownload = z.infer<typeof workspaceExportDownloadSchema>;
export const workspaceExportDownloadResponseSchema = z.object({ data: workspaceExportDownloadSchema });

/** Statuses in which the export is still being built (one at a time per workspace). */
export const WORKSPACE_EXPORT_ACTIVE_STATUSES: readonly WorkspaceExportStatus[] = ['pending', 'running'];

export function isWorkspaceExportActive(status: WorkspaceExportStatus): boolean {
  return WORKSPACE_EXPORT_ACTIVE_STATUSES.includes(status);
}
