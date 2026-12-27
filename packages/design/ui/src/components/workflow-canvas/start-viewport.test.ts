import { describe, expect, it } from 'vitest';
import { startViewport } from './workflow-canvas';

const trigger = { x: -140, width: 280 };

describe('startViewport', () => {
  it('opens a flow taller than the canvas at its trigger, centred', () => {
    expect(startViewport({ y: 0, height: 2000 }, trigger, { width: 800, height: 600 }, 1.5)).toEqual({ x: 400, y: 48, zoom: 1.5 });
  });

  it('leaves a flow that fits, and a canvas without a size, to the regular fit', () => {
    expect(startViewport({ y: 0, height: 200 }, trigger, { width: 800, height: 600 }, 1.5)).toBeNull();
    expect(startViewport({ y: 0, height: 2000 }, trigger, { width: 0, height: 0 }, 1.5)).toBeNull();
  });
});
