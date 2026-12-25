/** Twice the 16 px a tab shows it at. */
const SIZE = 32;

const cache = new Map<string, Promise<string | null>>();

async function draw(src: string): Promise<string | null> {
  const image = new Image();
  // Without it an image from the file host would taint the canvas.
  image.crossOrigin = 'anonymous';
  image.src = src;
  await image.decode();
  const { naturalWidth, naturalHeight } = image;
  const context = Object.assign(document.createElement('canvas'), { width: SIZE, height: SIZE }).getContext('2d');
  if (!context || !naturalWidth || !naturalHeight) return null;
  const scale = SIZE / Math.max(naturalWidth, naturalHeight);
  const [width, height] = [naturalWidth * scale, naturalHeight * scale];
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, (SIZE - width) / 2, (SIZE - height) / 2, width, height);
  return context.canvas.toDataURL('image/png');
}

/**
 * An app's logo as a small PNG data URL, for a tab of the desktop app: the
 * title bar and its menus can't load the platform's images. Null when the
 * image can't be read.
 */
export function appIconPng(src: string): Promise<string | null> {
  if (!src) return Promise.resolve(null);
  let icon = cache.get(src);
  if (!icon) {
    icon = draw(src).catch(() => null);
    cache.set(src, icon);
  }
  return icon;
}
