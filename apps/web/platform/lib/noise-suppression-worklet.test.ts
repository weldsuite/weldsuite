/**
 * The noise-suppression worklet the platform serves (public/df3-worklet-processor.js,
 * copied from @weldsuite/df3-noise-suppression): frames go to the worker over a
 * direct port when one is connected (never through the main thread), and a
 * burst of frames after a stall cannot leave the voice permanently delayed.
 * Tested here because the package itself has no test runner.
 */

import { beforeAll, describe, expect, it, vi } from 'vitest';

interface FakePort {
  postMessage: ReturnType<typeof vi.fn>;
  onmessage: ((ev: { data: unknown }) => void) | null;
}

const fakePort = (): FakePort => ({ postMessage: vi.fn(), onmessage: null });

interface Processor {
  port: FakePort;
  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean;
}

let Processor: new () => Processor;

beforeAll(async () => {
  (globalThis as Record<string, unknown>).AudioWorkletProcessor = class {
    port = fakePort();
  };
  (globalThis as Record<string, unknown>).registerProcessor = (_name: string, ctor: new () => Processor) => {
    Processor = ctor;
  };
  // A worklet is a script that registers itself, not a module with exports,
  // so it is imported for its side effect through a non-literal specifier.
  const worklet = '@weldsuite/df3-noise-suppression/worklet';
  await import(/* @vite-ignore */ worklet);
});

const FRAME = 480;
const BLOCK = 128;

/** A processed frame whose every sample is `value`, so output tells frames apart. */
const frame = (value: number) => new Float32Array(FRAME).fill(value);

/** Run one 128-sample render quantum and return what it output. */
function render(p: Processor): Float32Array {
  const out = new Float32Array(BLOCK);
  p.process([[new Float32Array(BLOCK)]], [[out]]);
  return out;
}

/** Deliver a processed frame the way the worker does. */
function deliver(port: FakePort, value: number) {
  port.onmessage?.({ data: { type: 'processed-frame', pcm: frame(value) } });
}

describe('df3 worklet · where frames go', () => {
  it('sends captured frames over the main-thread port when no worker port is connected', () => {
    const p = new Processor();
    for (let i = 0; i < 4; i++) render(p); // 512 samples: one full frame captured
    expect(p.port.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'capture-frame' }),
      expect.any(Array),
    );
  });

  it('sends them straight to the worker once connected, and plays what comes back on that port', () => {
    const p = new Processor();
    const workerPort = fakePort();
    p.port.onmessage?.({ data: { type: 'connect', port: workerPort } });

    for (let i = 0; i < 4; i++) render(p);
    expect(workerPort.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'capture-frame' }),
      expect.any(Array),
    );
    expect(p.port.postMessage).not.toHaveBeenCalled();

    deliver(workerPort, 0.5);
    expect(render(p)[0]).toBe(0.5);
  });
});

describe('df3 worklet · switching engines', () => {
  /** A worklet on `first`, playing a frame of `value` (128 of its 480 samples played). */
  function playingOn(first: FakePort, value: number): Processor {
    const p = new Processor();
    p.port.onmessage?.({ data: { type: 'connect', port: first } });
    deliver(first, value);
    render(p);
    return p;
  }

  /** The next `blocks` render quanta, as one array. */
  function renderBlocks(p: Processor, blocks: number): number[] {
    const out: number[] = [];
    for (let i = 0; i < blocks; i++) out.push(...render(p));
    return out;
  }

  it('crossfades from the old engine to the new one (RNNoise → DeepFilterNet)', () => {
    const rnnoise = fakePort();
    const deepFilter = fakePort();
    const p = playingOn(rnnoise, 1);
    deliver(rnnoise, 1); // RNNoise's next frame, queued when the switch comes

    p.port.onmessage?.({ data: { type: 'connect', port: deepFilter } });
    deliver(deepFilter, 1);

    // The rest of the frame playing (352 samples), RNNoise's queued frame
    // fading out, DeepFilterNet's first frame fading in.
    const out = renderBlocks(p, 11);
    const old = out.slice(352, 352 + FRAME);
    const next = out.slice(352 + FRAME, 352 + 2 * FRAME);
    expect(out.slice(0, 352).every((v) => v === 1)).toBe(true);
    expect(old[0]).toBeCloseTo(1);
    expect(old[FRAME - 1]).toBeLessThan(0.01);
    expect(next[0]).toBe(0);
    expect(next[FRAME - 1]).toBeGreaterThan(0.99);

    // Captured frames went to the new engine only.
    expect(deepFilter.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'capture-frame' }),
      expect.any(Array),
    );
    expect(rnnoise.postMessage).not.toHaveBeenCalled();
  });

  it('drops a frame the old engine sends after the new one has answered', () => {
    const deepFilter = fakePort();
    const rnnoise = fakePort();
    const p = playingOn(deepFilter, 0.2);

    // DeepFilterNet can't keep up: back to RNNoise, which answers first.
    p.port.onmessage?.({ data: { type: 'connect', port: rnnoise } });
    deliver(rnnoise, 0.5);
    deliver(deepFilter, 0.9); // late, from the engine the worklet left

    const out = renderBlocks(p, 8);
    expect(Math.max(...out)).toBeLessThanOrEqual(0.5);
    expect(Math.max(...out)).toBeGreaterThan(0.45);
  });

  it('gives an engine that asks for more headroom a frame of silence inside the crossfade', () => {
    const rnnoise = fakePort();
    const deepFilter = fakePort();
    const p = playingOn(rnnoise, 1);
    deliver(rnnoise, 1);

    p.port.onmessage?.({ data: { type: 'connect', port: deepFilter, jitterFrames: 2 } });
    deliver(deepFilter, 1);

    const out = renderBlocks(p, 15);
    const old = out.slice(352, 352 + FRAME);
    const gap = out.slice(352 + FRAME, 352 + 2 * FRAME);
    const next = out.slice(352 + 2 * FRAME, 352 + 3 * FRAME);
    expect(old[0]).toBeCloseTo(1);
    expect(old[FRAME - 1]).toBeLessThan(0.01);
    expect(gap.every((v) => v === 0)).toBe(true);
    expect(next[0]).toBe(0);
    expect(next[FRAME - 1]).toBeGreaterThan(0.99);
  });

  it('starts with the headroom the first engine asks for', () => {
    const deepFilter = fakePort();
    const p = new Processor();
    p.port.onmessage?.({ data: { type: 'connect', port: deepFilter, jitterFrames: 2 } });
    deliver(deepFilter, 0.4);
    expect(render(p)[0]).toBe(0); // one frame is not enough yet
    deliver(deepFilter, 0.4);
    expect(render(p)[0]).toBeCloseTo(0.4);
  });

  it('plays the first engine without a fade when nothing has played yet', () => {
    const rnnoise = fakePort();
    const p = new Processor();
    p.port.onmessage?.({ data: { type: 'connect', port: rnnoise } });
    deliver(rnnoise, 0.7);
    expect(render(p)[0]).toBeCloseTo(0.7);
  });
});

describe('df3 worklet · latency', () => {
  it('plays every frame in order while they arrive on time', () => {
    const p = new Processor();
    deliver(p.port, 1);
    deliver(p.port, 2);
    const played: number[] = [];
    for (let i = 0; i < 8; i++) played.push(render(p)[0]);
    // First sample of each 128-sample block: frame 1 covers samples 0–479,
    // frame 2 covers 480–959. Both frames, in order, nothing dropped.
    expect(played).toEqual([1, 1, 1, 1, 2, 2, 2, 2]);
  });

  it('drops the oldest frames of a burst instead of keeping them as delay', () => {
    const p = new Processor();
    deliver(p.port, 1);
    render(p); // playback started on frame 1

    // A stall: six frames arrive at once (60 ms of audio).
    for (let v = 2; v <= 7; v++) deliver(p.port, v);

    // The rest of frame 1 plays, then only the newest two frames are left.
    const values = new Set<number>();
    for (let i = 0; i < 12; i++) values.add(render(p)[0]);
    expect(values.has(6)).toBe(true);
    expect(values.has(7)).toBe(true);
    for (const stale of [2, 3, 4, 5]) expect(values.has(stale)).toBe(false);
  });
});
