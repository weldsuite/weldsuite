import * as React from 'react';
import { MOTION_EASE, motionDisabled } from '../lib/motion';

interface Mark {
  scope: string;
  at: number;
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Where each `[data-glide]` container's indicator was last seen. */
const lastMarks = new WeakMap<Element, Mark>();

/** An indicator that has been gone longer than this (ms) appears in place. */
const MAX_AGE = 1000;

const GLIDE_MS = 320;

/** The glide's scale works from the corner its position is measured at. */
const ORIGIN: React.CSSProperties = { transformOrigin: '0 0' };

/** The element's box in its container's scrolled content, so scrolling in between doesn't count as movement. */
function measure(node: Element, container: Element): Omit<Mark, 'scope' | 'at'> {
  const box = node.getBoundingClientRect();
  const origin = container.getBoundingClientRect();
  return {
    left: box.left - origin.left + container.scrollLeft,
    top: box.top - origin.top + container.scrollTop,
    width: box.width,
    height: box.height,
  };
}

/**
 * Brings a glide up to this moment before it is measured. The page's clock only
 * moves with its frames, so after a busy moment it lags behind what is on
 * screen, and the next glide would start from where the highlight was before.
 */
function catchUp(glide: Animation | null) {
  if (glide?.playState !== 'running' || typeof glide.startTime !== 'number') return;
  glide.currentTime = Math.min(performance.now() - glide.startTime, GLIDE_MS);
}

export interface GlideIndicatorProps extends React.ComponentPropsWithoutRef<'span'> {
  /**
   * Which list the indicator belongs to. When a container shows another list
   * (the sidebar, after switching apps), the scope changes and the indicator
   * starts in place instead of crossing over from an unrelated item.
   */
  scope?: string;
}

/**
 * The highlight of a list's active item, which glides from the item that was
 * active before. Render it inside the active item only, positioned with
 * `className`, and mark the element around all items with `data-glide`:
 *
 *   <nav data-glide className="isolate">
 *     {items.map((item) => (
 *       <a key={item.id} className="relative" aria-current={item.active ? 'page' : undefined}>
 *         {item.active && <GlideIndicator className="absolute inset-0 -z-10 rounded-md bg-accent" />}
 *         {item.label}
 *       </a>
 *     ))}
 *   </nav>
 *
 * It is decoration: the item itself carries `aria-current` or `aria-selected`.
 * The old indicator reports its box as it unmounts, mid-glide included, so a
 * quick second click continues from where the highlight is.
 */
export function GlideIndicator({ scope = '', style, ...props }: Readonly<GlideIndicatorProps>) {
  const ref = React.useRef<HTMLSpanElement>(null);
  const glide = React.useRef<Animation | null>(null);

  React.useLayoutEffect(() => {
    const node = ref.current;
    const container = node?.closest('[data-glide]');
    if (!node || !container) return;

    const from = lastMarks.get(container);
    const to = measure(node, container);
    if (from?.scope === scope && performance.now() - from.at < MAX_AGE && to.width > 0 && to.height > 0 && !motionDisabled()) {
      const x = from.left - to.left;
      const y = from.top - to.top;
      const moved = Math.abs(x) > 0.5 || Math.abs(y) > 0.5 || Math.abs(from.width - to.width) > 0.5;
      if (moved) {
        glide.current = node.animate(
          [
            { transform: `translate(${x}px, ${y}px) scale(${from.width / to.width}, ${from.height / to.height})` },
            { transform: 'none' },
          ],
          { duration: GLIDE_MS, easing: MOTION_EASE },
        );
      }
    }

    return () => {
      catchUp(glide.current);
      lastMarks.set(container, { scope, at: performance.now(), ...measure(node, container) });
    };
  }, [scope]);

  return <span ref={ref} aria-hidden="true" data-slot="glide-indicator" style={{ ...ORIGIN, ...style }} {...props} />;
}
