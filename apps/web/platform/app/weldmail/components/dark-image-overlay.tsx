import { useEffect, useState } from 'react';
import { darkImageVersion, type DarkImageVersion, type SurfaceRgb } from '../lib/dark-email-images';
import { parseColor, readSurfaceColor, toRgb, useAppDarkMode } from './isolated-html-content';

interface OverlayImage extends DarkImageVersion {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Whether the image sits in a block of `container` that has a background of its own. */
function hasOwnBackground(img: Element, container: Element): boolean {
  for (let el: Element | null = img; el && el !== container; el = el.parentElement) {
    const { backgroundColor, backgroundImage } = getComputedStyle(el);
    if (backgroundImage && backgroundImage !== 'none') return true;
    if ((parseColor(backgroundColor)?.a ?? 0) > 0.5) return true;
  }
  return false;
}

/**
 * Makes dark logos in an editor (or a signature preview) readable in dark mode
 * by drawing the readable version over them. The images themselves are never
 * touched, nor styled: what the editor holds is what is saved and sent, and
 * browsers write the styles of copied or moved content into it.
 *
 * Render it next to the container, in a `relative` element that has the
 * container's size.
 */
export function DarkImageOverlay({ containerRef }: Readonly<{ containerRef: React.RefObject<HTMLElement | null> }>) {
  const isDark = useAppDarkMode();
  const [surface, setSurface] = useState<SurfaceRgb | null>(null);
  const [overlays, setOverlays] = useState<OverlayImage[]>([]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !isDark) return undefined;
    const surfaceRgb = toRgb(readSurfaceColor(container));
    setSurface(surfaceRgb);
    const versions = new Map<string, DarkImageVersion | null>();

    const update = () => {
      const origin = container.getBoundingClientRect();
      const next: OverlayImage[] = [];
      for (const img of container.querySelectorAll('img')) {
        if (!img.complete || img.naturalWidth === 0 || hasOwnBackground(img, container)) continue;
        const key = img.currentSrc || img.src;
        if (!versions.has(key)) versions.set(key, darkImageVersion(img, surfaceRgb));
        const version = versions.get(key);
        const rect = img.getBoundingClientRect();
        if (!version || rect.width === 0 || rect.height === 0) continue;
        next.push({
          ...version,
          left: rect.left - origin.left,
          top: rect.top - origin.top,
          width: rect.width,
          height: rect.height,
        });
      }
      setOverlays((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
    };

    update();
    const mutations = new MutationObserver(update);
    mutations.observe(container, { subtree: true, childList: true, characterData: true, attributes: true });
    const resizes = new ResizeObserver(update);
    resizes.observe(container);
    // Neither event bubbles.
    container.addEventListener('load', update, true);
    container.addEventListener('scroll', update, true);
    return () => {
      mutations.disconnect();
      resizes.disconnect();
      container.removeEventListener('load', update, true);
      container.removeEventListener('scroll', update, true);
    };
  }, [containerRef, isDark]);

  if (!isDark || !surface || overlays.length === 0) return null;
  const surfaceColor = `rgb(${surface.r} ${surface.g} ${surface.b})`;
  return (
    <div aria-hidden="true" data-testid="dark-image-overlay" className="pointer-events-none absolute inset-0 overflow-hidden">
      {overlays.map(({ src, onWhite, ...box }) => (
        <img
          key={`${box.left}:${box.top}`}
          src={src}
          alt=""
          className="absolute max-w-none"
          style={{ ...box, backgroundColor: onWhite ? '#ffffff' : surfaceColor }}
        />
      ))}
    </div>
  );
}
