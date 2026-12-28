/**
 * WeldSuite's motion, for the animations CSS can't express (an element that
 * travels from where another one was). Everything here moves only `transform`
 * and `opacity`, so it stays on the compositor, and does nothing for people
 * who prefer reduced motion.
 *
 * `MOTION_EASE` leaves fast and settles softly. The platform's `globals.css`
 * carries the same curve as `--ease-smooth`.
 */
export const MOTION_EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';

/** Whether to skip movement: reduced motion, or no Web Animations (jsdom). */
export function motionDisabled(): boolean {
  return (
    typeof window === 'undefined' ||
    typeof Element.prototype.animate !== 'function' ||
    (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false)
  );
}
