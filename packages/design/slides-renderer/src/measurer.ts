/**
 * The text measurer slides lay out with in the browser: canvas measurement
 * (the real fonts), cached, falling back to built-in metrics where there is
 * no canvas (tests, workers without OffscreenCanvas).
 */

import { CachedMeasurer, CanvasMeasurer, MetricsMeasurer, type TextMeasurer } from '@weldsuite/docs-engine';

let shared: CachedMeasurer | null = null;
let fontsVersion = 0;
const listeners = new Set<() => void>();

/** Bumped when web fonts finish loading: layouts made before then used fallback widths. */
export function subscribeFonts(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getFontsVersion(): number {
  return fontsVersion;
}

type MeasureContext = ConstructorParameters<typeof CanvasMeasurer>[0];

function canvasContext(): MeasureContext | null {
  try {
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(1, 1).getContext('2d');
    if (typeof document !== 'undefined') return document.createElement('canvas').getContext('2d');
  } catch {
    // No canvas here.
  }
  return null;
}

export function slideMeasurer(): CachedMeasurer {
  if (!shared) {
    const ctx = canvasContext();
    const inner: TextMeasurer = ctx ? new CanvasMeasurer(ctx) : new MetricsMeasurer();
    const measurer = new CachedMeasurer(inner);
    shared = measurer;
    // Widths change once web fonts finish loading.
    if (typeof document !== 'undefined' && document.fonts?.addEventListener) {
      document.fonts.addEventListener('loadingdone', () => {
        measurer.clear();
        fontsVersion++;
        for (const listener of listeners) listener();
      });
    }
  }
  return shared;
}
