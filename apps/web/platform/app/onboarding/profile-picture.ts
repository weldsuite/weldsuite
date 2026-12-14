/**
 * The profile picture picked during onboarding.
 *
 * It can only be uploaded once the new workspace is ready (the avatar upload,
 * `PUT /settings/profile/avatar`, is a workspace route), and on an OIDC
 * provider activating the workspace reloads the page in between. So the
 * picture waits in sessionStorage, shrunk first so it fits there and stays
 * well under the upload's 5 MB limit.
 */

const PENDING_PICTURE_KEY = 'weldsuite:pending-profile-picture';

/** The longest side of the stored picture, in pixels: plenty for an avatar. */
const MAX_SIDE = 512;

/**
 * A data URL of `file` scaled down to fit `MAX_SIDE`, as WebP where the
 * browser can write it (PNG otherwise, which keeps transparency too).
 * Rejects when the file is not an image the browser can read.
 */
export async function shrinkPicture(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('No 2D canvas');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/webp', 0.9);
  } finally {
    bitmap.close();
  }
}

export function setPendingProfilePicture(dataUrl: string): void {
  try {
    sessionStorage.setItem(PENDING_PICTURE_KEY, dataUrl);
  } catch {
    // sessionStorage unavailable or full: the picture is skipped, not the signup.
  }
}

export function clearPendingProfilePicture(): void {
  try {
    sessionStorage.removeItem(PENDING_PICTURE_KEY);
  } catch {
    // Best effort.
  }
}

/** The waiting picture, removed from storage as it is read. */
export function takePendingProfilePicture(): string | null {
  try {
    const dataUrl = sessionStorage.getItem(PENDING_PICTURE_KEY);
    sessionStorage.removeItem(PENDING_PICTURE_KEY);
    return dataUrl;
  } catch {
    return null;
  }
}
