/**
 * WeldDrive's public file links (Zod 4): `/api/files/:id/public-link`,
 * `/api/drive/settings`, and what a visitor's page reads from
 * `/public/drive/links/:token` without signing in.
 */

import { z } from 'zod';

/** Shortest and longest password a public link takes. */
export const DRIVE_LINK_PASSWORD_MIN = 6;
export const DRIVE_LINK_PASSWORD_MAX = 128;

/**
 * `PUT /api/files/:id/public-link`: creates the link or changes it; a field
 * left out stays as it is. `password: null` removes the password,
 * `expiresAt: null` makes the link last until it is turned off.
 */
export const saveDrivePublicLinkSchema = z.object({
  password: z.string().min(DRIVE_LINK_PASSWORD_MIN).max(DRIVE_LINK_PASSWORD_MAX).nullable().optional(),
  expiresAt: z.string().datetime({ offset: true }).nullable().optional(),
  allowDownload: z.boolean().optional(),
});
export type SaveDrivePublicLinkInput = z.infer<typeof saveDrivePublicLinkSchema>;

/** A file's public link, as its owner and editors see it. */
export interface DrivePublicLink {
  id: string;
  fileId: string;
  /** What goes after `/s/drive/` in the link; null when the server has no signing key. */
  token: string | null;
  hasPassword: boolean;
  allowDownload: boolean;
  expiresAt: string | null;
  expired: boolean;
  viewCount: number;
  downloadCount: number;
  lastViewedAt: string | null;
  createdById: string | null;
  createdAt: string;
  updatedAt: string;
}

/** `GET /api/files/:id/public-link`. */
export interface DrivePublicLinkState {
  /** The workspace allows public links (Settings → Apps → WeldDrive). */
  allowed: boolean;
  /** This file can get one: only files uploaded to WeldDrive can. */
  linkable: boolean;
  /** The server can make links (it has its signing key and master database). */
  configured: boolean;
  link: DrivePublicLink | null;
}

/** `GET` and `PUT /api/drive/settings`. */
export interface DriveSettings {
  allowPublicLinks: boolean;
}

export const updateDriveSettingsSchema = z.object({
  allowPublicLinks: z.boolean().optional(),
});
export type UpdateDriveSettingsInput = z.infer<typeof updateDriveSettingsSchema>;

/** The file a visitor opens, once the password was given (or there is none). */
export interface DrivePublicFile {
  name: string;
  mimeType: string | null;
  fileType: string | null;
  size: number | null;
  updatedAt: string | null;
}

/** `GET /public/drive/links/:token`. */
export interface DrivePublicLinkView {
  needsPassword: boolean;
  allowDownload: boolean;
  expiresAt: string | null;
  /** Null while the password is still needed. */
  file: DrivePublicFile | null;
}

/** `POST /public/drive/links/:token/unlock`. */
export interface DrivePublicLinkAccess {
  /** Sent back as `?access=` (or a bearer header) to open the file. */
  access: string;
  expiresAt: string;
}
