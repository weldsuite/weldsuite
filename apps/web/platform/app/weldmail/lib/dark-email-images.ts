/**
 * Logos in emails read in dark mode.
 *
 * A signature or header logo is usually dark artwork on a transparent
 * background, drawn for a white page: on the dark reading pane it disappears.
 * Pixels we can read (images on our own origin, such as signature logos, and
 * embedded ones) get their dark parts lightened, the way dark text is. Images on
 * other hosts can't be read by a script, so they keep a white background, as the
 * sender designed them; it only shows through where the image is transparent.
 */

export interface SurfaceRgb { r: number; g: number; b: number }

export type DarkImageTreatment = 'keep' | 'lighten' | 'plate';

/** Pixels more transparent than this don't count as artwork. */
const VISIBLE_ALPHA = 32;
/** Below this share of see-through pixels the image brings its own background. */
const MIN_TRANSPARENT_SHARE = 0.02;
/** Share of the artwork that has to be hard to see before the image is touched. */
const MIN_DARK_SHARE = 0.1;
/** Above this share of light artwork, dark parts are drawn on light ones: lightening would erase them. */
const MAX_LIGHT_SHARE = 0.05;
const LIGHT_LUMINANCE = 0.6;
/** Contrast against the surface that grey artwork needs. */
const MIN_NEUTRAL_CONTRAST = 4.5;
/** Brand colors stay recognisable with less, so they are changed later. */
const MIN_COLOR_CONTRAST = 2.2;
/** Tracking pixels and layout spacers. */
const SPACER_SIZE = 2;
/** Larger images are photos or banners, not worth walking pixel by pixel. */
const MAX_PIXELS = 2_000_000;

const LINEAR = Float64Array.from({ length: 256 }, (_, value) => {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

function luminance(r: number, g: number, b: number): number {
  return 0.2126 * LINEAR[r] + 0.7152 * LINEAR[g] + 0.0722 * LINEAR[b];
}

/** Whether a pixel is too dark to make out on a surface of `surfaceLuminance`. */
function isLostOn(surfaceLuminance: number, r: number, g: number, b: number): boolean {
  const contrast = (luminance(r, g, b) + 0.05) / (surfaceLuminance + 0.05);
  const isColor = Math.max(r, g, b) - Math.min(r, g, b) > 64;
  return contrast < (isColor ? MIN_COLOR_CONTRAST : MIN_NEUTRAL_CONTRAST);
}

/** What RGBA `pixels` need to be readable on `surface`. */
export function classifyImagePixels(pixels: Uint8ClampedArray, surface: SurfaceRgb): DarkImageTreatment {
  const surfaceLuminance = luminance(surface.r, surface.g, surface.b);
  let visible = 0;
  let dark = 0;
  let light = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < VISIBLE_ALPHA) continue;
    visible += 1;
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    if (isLostOn(surfaceLuminance, r, g, b)) dark += 1;
    else if (luminance(r, g, b) > LIGHT_LUMINANCE) light += 1;
  }
  const total = pixels.length / 4;
  if (visible === 0 || (total - visible) / total < MIN_TRANSPARENT_SHARE) return 'keep';
  if (dark / visible < MIN_DARK_SHARE) return 'keep';
  return light / visible > MAX_LIGHT_SHARE ? 'plate' : 'lighten';
}

/**
 * Lightens, in place, the pixels that are lost on `surface`: lightness is
 * mirrored and hue kept, so black becomes near-white and navy a light blue.
 */
export function lightenDarkPixels(pixels: Uint8ClampedArray, surface: SurfaceRgb): void {
  const surfaceLuminance = luminance(surface.r, surface.g, surface.b);
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] === 0) continue;
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    if (!isLostOn(surfaceLuminance, r, g, b)) continue;
    const sum = Math.max(r, g, b) + Math.min(r, g, b);
    const target = Math.min(Math.max(510 - sum, 0.7 * 510), 0.93 * 510);
    // Same distance between the channels, around the new lightness.
    const shift = (target - sum) / 2;
    pixels[i] = r + shift;
    pixels[i + 1] = g + shift;
    pixels[i + 2] = b + shift;
  }
}

/** How to show a loaded image on a dark surface: its source, and whether it goes on white. */
export interface DarkImageVersion { src: string; onWhite: boolean }

/** The version of a loaded image that is readable on `surface`; null when the image already is. */
export function darkImageVersion(img: HTMLImageElement, surface: SurfaceRgb): DarkImageVersion | null {
  const { naturalWidth: width, naturalHeight: height } = img;
  if (width <= SPACER_SIZE || height <= SPACER_SIZE) return null;
  const onWhite = { src: img.currentSrc || img.src, onWhite: true };
  if (width * height > MAX_PIXELS) return onWhite;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(img, 0, 0, width, height);
    // Throws for an image from another host.
    const image = context.getImageData(0, 0, width, height);
    const treatment = classifyImagePixels(image.data, surface);
    if (treatment === 'keep') return null;
    if (treatment === 'plate') return onWhite;
    lightenDarkPixels(image.data, surface);
    context.putImageData(image, 0, 0);
    return { src: canvas.toDataURL('image/png'), onWhite: false };
  } catch {
    return onWhite;
  }
}

function adaptLoadedImage(img: HTMLImageElement, surface: SurfaceRgb) {
  const version = darkImageVersion(img, surface);
  if (!version) return;
  if (version.onWhite) {
    img.style.setProperty('background-color', '#ffffff', 'important');
    return;
  }
  // Either would win over the new `src`.
  img.removeAttribute('srcset');
  if (img.parentElement?.tagName === 'PICTURE') {
    img.parentElement.querySelectorAll('source').forEach((source) => source.remove());
  }
  img.src = version.src;
}

/** Makes `images`, which sit on the dark `surface`, readable there, each once it has loaded. */
export function adaptImagesToDarkMode(images: Iterable<HTMLImageElement>, surface: SurfaceRgb) {
  for (const img of images) {
    if (img.complete && img.naturalWidth > 0) adaptLoadedImage(img, surface);
    else img.addEventListener('load', () => adaptLoadedImage(img, surface), { once: true });
  }
}
