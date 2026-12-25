/**
 * WeldPhotos entity events. A photo is its owner's alone until they share it,
 * and these reach the whole workspace (activity, webhooks), so they never
 * carry a file's name, an album's name or where a photo was taken.
 */
export const PHOTOS_ENTITY_EVENTS = {
  /** `deleted`: moved to the trash. `purged`: gone for good. */
  photo: ['created', 'updated', 'deleted', 'restored', 'purged'],
  /** `updated`: its details, its sharing or the photos in it changed. */
  photo_album: ['created', 'updated', 'deleted'],
} as const;
