/**
 * Folding two ops into one, where that is simple: ops that only `set` node
 * properties (a drag, a resize, a rotation, a colour being picked) become one
 * `set` per node, the later value of each key winning. A drag sends one
 * batch per round trip to the room; without this each batch would carry
 * every pointer move made meanwhile.
 */

import { batch, unbatch, type Op } from './types';

/**
 * One op with the effect of `first` then `second`, or null when they don't
 * both only set node properties. Composing two inverses newest first gives
 * the inverse of the composed op: `composeSets(inverse2, inverse1)`.
 */
export function composeSets(first: Op, second: Op): Op | null {
  const patches = new Map<string, Record<string, unknown>>();
  for (const o of [...unbatch(first), ...unbatch(second)]) {
    if (o.type !== 'set') return null;
    let patch = patches.get(o.id);
    if (!patch) {
      patch = {};
      patches.set(o.id, patch);
    }
    Object.assign(patch, o.patch);
  }
  return batch([...patches].map(([id, patch]) => ({ type: 'set' as const, id, patch })));
}
