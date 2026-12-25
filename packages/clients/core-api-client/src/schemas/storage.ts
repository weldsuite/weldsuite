/**
 * Storage upload schemas (Zod 4) — powers /api/storage/*.
 *
 * 3-step worker-proxied upload flow:
 *   1. POST /generate-upload-url  -> { uploadUrl, uploadToken, fileKey }
 *   2. PUT  {uploadUrl}            -> raw body, returns ETag (token-authenticated, not Clerk)
 *   3. POST /confirm-upload        -> { file }
 *
 * With `resumable: true` (WeldDrive only) step 2 is one PUT per piece,
 * `{uploadUrl}/parts/{number}` (from 1), each `chunkSize` bytes but the last.
 * GET {uploadUrl} tells which pieces arrived, DELETE drops the upload.
 */

import { z } from 'zod';

/** The largest file WeldDrive takes, uploaded in pieces. Kept in step with `MAX_DRIVE_UPLOAD_BYTES` in `rust/modules/core-files`. */
export const DRIVE_MAX_FILE_BYTES = 10 * 1024 * 1024 * 1024;

export const generateUploadUrlSchema = z.object({
  fileName: z.string().min(1),
  contentType: z.string().min(1),
  fileSize: z.number().int().min(0),
  folder: z.string().optional(),
  entityType: z.string().optional(),
  entityId: z.string().nullish(),
  /** false (default): the private bucket, readable by workspace members only.
   *  true: the public bucket, for anything shown outside the workspace. */
  isPublic: z.boolean().optional().default(false),
  /** Upload in pieces, so it can go on after an interruption (folders `drive` and `photos`, at least 1 byte). */
  resumable: z.boolean().optional(),
});

export const confirmUploadSchema = z.object({
  uploadToken: z.string().min(1),
  fileKey: z.string().min(1),
  etag: z.string().optional(),
});

export type GenerateUploadUrlInput = z.infer<typeof generateUploadUrlSchema>;
export type ConfirmUploadInput = z.infer<typeof confirmUploadSchema>;

/** `private` objects are served by app-api `/api/storage/private/*` only. */
export const storageBucketSchema = z.enum(['public', 'private']);
export type StorageBucket = z.infer<typeof storageBucketSchema>;

/** `POST /generate-upload-url` (not enveloped). */
export const generateUploadUrlResponseSchema = z.object({
  success: z.boolean(),
  uploadUrl: z.string(),
  uploadToken: z.string(),
  fileKey: z.string(),
  bucket: storageBucketSchema,
  /** Resumable uploads: the size of a piece, in bytes. */
  chunkSize: z.number().int().positive().optional(),
  /** Resumable uploads: until when it can go on (Unix milliseconds). */
  expiresAt: z.number().int().optional(),
});
export type GenerateUploadUrlResponse = z.infer<typeof generateUploadUrlResponseSchema>;

/** `GET /upload/:token` (not enveloped): how far a resumable upload is. */
export const uploadStatusSchema = z.object({
  fileSize: z.number().int(),
  chunkSize: z.number().int().positive(),
  /** The numbers (from 1) of the pieces that arrived whole. */
  uploadedParts: z.array(z.number().int()),
  expiresAt: z.number().int(),
});
export type UploadStatus = z.infer<typeof uploadStatusSchema>;

/** `POST /confirm-upload` (not enveloped). */
export const confirmUploadResponseSchema = z.object({
  success: z.boolean(),
  file: z.object({
    id: z.string(),
    fileName: z.string(),
    fileKey: z.string(),
    fileSize: z.number(),
    mimeType: z.string(),
    url: z.string(),
    isPublic: z.boolean(),
    bucket: storageBucketSchema,
  }),
});
export type ConfirmUploadResponse = z.infer<typeof confirmUploadResponseSchema>;

/** `POST /access` → `{ data }`: the files cookie is set; refresh before `expiresAt` (Unix seconds). */
export const filesAccessSchema = z.object({
  workspaceId: z.string(),
  expiresAt: z.number().int(),
});
export type FilesAccess = z.infer<typeof filesAccessSchema>;

/** One signed object URL from `POST /sign`. */
export const signedObjectUrlSchema = z.object({
  url: z.string(),
  expiresAt: z.number().int(),
});

/** `POST /sign` → `{ data }`: each reference of the caller's workspace to its signed URL. */
export const signedObjectUrlsSchema = z.record(z.string(), signedObjectUrlSchema);
export type SignedObjectUrls = z.infer<typeof signedObjectUrlsSchema>;

/** `POST /migrate-private` → `{ data }`: one batch of moving private drive files. */
export const privateFilesMigrationBatchSchema = z.object({
  moved: z.number().int(),
  repointed: z.number().int(),
  skipped: z.array(
    z.object({
      id: z.string(),
      reason: z.enum(['no-key', 'foreign-key', 'missing-object']),
    }),
  ),
  updated: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      folderId: z.string().nullable(),
      fileType: z.string(),
      url: z.string(),
    }),
  ),
  cursor: z.string().nullable(),
  done: z.boolean(),
});
export type PrivateFilesMigrationBatch = z.infer<typeof privateFilesMigrationBatchSchema>;
