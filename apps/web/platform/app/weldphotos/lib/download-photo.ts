import type { Photo } from '@weldsuite/app-api-client/schemas/photos';

function save(href: string, name: string) {
  const link = document.createElement('a');
  link.href = href;
  link.download = name;
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
}

/** Browsers drop downloads that start in the same instant. */
const BETWEEN_MS = 400;

/** Saves the originals. From the app's own origin they go straight to disk; elsewhere `download` is ignored, so they are read first. */
export async function downloadPhotos(photos: readonly Pick<Photo, 'url' | 'name'>[]): Promise<void> {
  for (const [index, { url, name }] of photos.entries()) {
    if (index > 0) await new Promise((resolve) => setTimeout(resolve, BETWEEN_MS));
    if (new URL(url, location.href).origin === location.origin) {
      save(url, name);
      continue;
    }
    const response = await fetch(url, { credentials: 'include' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blobUrl = URL.createObjectURL(await response.blob());
    save(blobUrl, name);
    URL.revokeObjectURL(blobUrl);
  }
}
