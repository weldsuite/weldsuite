/**
 * A uniform random integer in [0, max), for a whole `max` from 1 to 256, from
 * `crypto.getRandomValues`. Rejection sampling: a byte at or above the
 * largest multiple of `max` is drawn again, so no value is likelier than
 * another (a plain modulo would favour the low ones).
 */
export function randomBelow(max: number): number {
  if (!Number.isInteger(max) || max < 1 || max > 256) throw new RangeError(`randomBelow takes 1 to 256, not ${max}`);
  const limit = 256 - (256 % max);
  const bytes = new Uint8Array(1);
  let value: number;
  do {
    crypto.getRandomValues(bytes);
    value = bytes[0] ?? 0;
  } while (value >= limit);
  return value % max;
}
