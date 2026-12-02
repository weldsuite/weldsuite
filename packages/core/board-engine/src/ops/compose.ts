/**
 * Folding two ops into one, where that is simple: ops that only `set`
 * element properties (a drag, a resize, a rotation) become one `set` per
 * element, the later value of each key winning. A drag sends one batch per
 * round trip to the room, and without this each batch carried every pointer
 * move made meanwhile, each moving every dragged element.
 */

import { batch, unbatch, type Op } from './types';

/**
 * One op with the effect of `first` then `second`, or null when they don't
 * both only set element properties. Applied, it leaves every element as the
 * two in a row do (object keys may come in another order, which snapshots
 * don't depend on). Composing two inverses newest first gives the inverse of
 * the composed op: `composeSets(inverse2, inverse1)`.
 *
 * Sets of `parent` are left alone: merging reorders sets of different
 * elements, and the room checks moves into frames in batch order (an element
 * may not move inside its own contents), so a valid sequence could come out
 * refused.
 */
export function composeSets(first: Op, second: Op): Op | null {
  const ops = [...unbatch(first), ...unbatch(second)];
  const patches = new Map<string, Record<string, unknown>>();
  for (const o of ops) {
    if (o.type !== 'set' || 'parent' in o.patch) return null;
    let patch = patches.get(o.id);
    if (!patch) {
      patch = {};
      patches.set(o.id, patch);
    }
    Object.assign(patch, o.patch);
  }
  return batch([...patches].map(([id, patch]) => ({ type: 'set' as const, id, patch })));
}
