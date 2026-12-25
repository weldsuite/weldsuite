/**
 * WeldPhotos: the contract of `/api/photos` (rust/modules/photos). Zod 4.
 *
 * A photo or video is a file of the workspace plus when it was taken, its
 * camera and its small pictures. It is its owner's alone until they put it in
 * an album others see.
 */

import { z } from 'zod';

/** The most photos one request changes. */
export const PHOTO_IDS_MAX = 200;
/** The most fingerprints `POST /known` takes. */
export const PHOTO_FINGERPRINTS_MAX = 500;
/** The largest small picture `POST /{id}/picture/{size}` takes. */
export const PHOTO_PICTURE_MAX_BYTES = 3 * 1024 * 1024;

export const PHOTO_KINDS = ['photo', 'video'] as const;
export type PhotoKind = (typeof PHOTO_KINDS)[number];

export const PHOTO_VIEWS = ['library', 'favorites', 'trash'] as const;
export type PhotoView = (typeof PHOTO_VIEWS)[number];

/** `thumb` is for the timeline, `preview` fills the viewer. */
export type PhotoPictureSize = 'thumb' | 'preview';

/** Who sees an album: its owner, chosen people, or everyone in the workspace. */
export const ALBUM_ACCESS = ['private', 'people', 'workspace'] as const;
export type AlbumAccess = (typeof ALBUM_ACCESS)[number];

export interface Photo {
  id: string;
  ownerId: string;
  isMine: boolean;
  kind: PhotoKind;
  name: string;
  mimeType: string;
  fileSize: number;
  /** The wall clock where it was taken, written as UTC: show it in UTC. */
  takenAt: string;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  camera: string | null;
  /** Where it was taken; its owner's alone. */
  latitude: number | null;
  longitude: number | null;
  description: string | null;
  isFavorite: boolean;
  /** The original. */
  url: string;
  thumbUrl: string | null;
  previewUrl: string | null;
  createdAt: string;
  deletedAt: string | null;
}

/** `YYYY-MM` and how many photos it holds. */
export interface PhotoMonth {
  month: string;
  count: number;
}

export interface KnownPhoto {
  id: string;
  fingerprint: string;
  inTrash: boolean;
}

export interface PhotoAlbum {
  id: string;
  ownerId: string;
  isMine: boolean;
  name: string;
  description: string | null;
  access: AlbumAccess;
  othersCanAdd: boolean;
  /** May the caller put photos in it? */
  canAdd: boolean;
  /** Who it is shared with; its owner's alone. */
  people: string[] | null;
  photoCount: number;
  coverPhotoId: string | null;
  coverUrl: string | null;
  coverPreviewUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PhotoFilter {
  view?: PhotoView;
  albumId?: string;
  kind?: PhotoKind;
  q?: string;
}

export interface ListPhotosQuery extends PhotoFilter {
  cursor?: string;
  /** Start at the end of this month (`YYYY-MM`). */
  month?: string;
  limit?: number;
}

export const createPhotoSchema = z.object({
  /** The key of an upload to the folder `photos`. */
  fileKey: z.string().min(1).max(1000),
  name: z.string().trim().min(1).max(255),
  mimeType: z.string().min(1).max(255),
  takenAt: z.iso.datetime(),
  width: z.number().int().nullish(),
  height: z.number().int().nullish(),
  durationMs: z.number().int().nullish(),
  camera: z.string().max(200).nullish(),
  latitude: z.number().min(-90).max(90).nullish(),
  longitude: z.number().min(-180).max(180).nullish(),
  /** SHA-256 in hex; the same file has the same one. */
  fingerprint: z.string().length(64).nullish(),
});
export type CreatePhotoInput = z.input<typeof createPhotoSchema>;

export const updatePhotoSchema = z.object({
  description: z.string().max(5000).nullish(),
  takenAt: z.iso.datetime().optional(),
});
export type UpdatePhotoInput = z.input<typeof updatePhotoSchema>;

export const albumInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().max(2000).nullish(),
  access: z.enum(ALBUM_ACCESS).optional(),
  othersCanAdd: z.boolean().optional(),
  people: z.array(z.string()).max(200).optional(),
});
export type CreateAlbumInput = z.input<typeof albumInputSchema>;
export type UpdateAlbumInput = Partial<CreateAlbumInput> & { coverPhotoId?: string | null };
