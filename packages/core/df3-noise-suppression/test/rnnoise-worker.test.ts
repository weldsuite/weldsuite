/**
 * The RNNoise worker with the real `@jitsi/rnnoise-wasm`: ready at once, and
 * the same protocol as the DeepFilterNet worker (direct port, main-thread
 * relay, dispose).
 */

import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { WorkerEvent, WorkerMessage } from '../src/types';

const FRAME = 480;

let scope: { onmessage: ((ev: { data: WorkerMessage }) => void) | null; postMessage: Mock; close: Mock };

async function startWorker(): Promise<void> {
  vi.resetModules();
  scope = { onmessage: null, postMessage: vi.fn(), close: vi.fn() };
  vi.stubGlobal('self', scope);
  await import('../src/rnnoise-worker');
}

const send = (msg: WorkerMessage) => scope.onmessage?.({ data: msg });
const events = () => scope.postMessage.mock.calls.map(([event]) => event as WorkerEvent);

async function ready(): Promise<void> {
  send({ type: 'init' });
  await vi.waitFor(() => expect(events().some((e) => e.type === 'ready' || e.type === 'error')).toBe(true));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('rnnoise worker', () => {
  it('is ready at once and names its engine', async () => {
    await startWorker();
    await ready();
    expect(events()).toContainEqual({ type: 'ready', directPort: true, engine: 'rnnoise' });
  });

  it('denoises frames from the worklet port and from the main-thread relay', async () => {
    await startWorker();
    await ready();

    const port = { onmessage: null as ((ev: { data: unknown }) => void) | null, postMessage: vi.fn() };
    send({ type: 'connect', port: port as unknown as MessagePort });
    port.onmessage?.({ data: { type: 'capture-frame', pcm: new Float32Array(FRAME).fill(0.01) } });
    expect((port.postMessage.mock.calls[0][0] as { pcm: Float32Array }).pcm).toHaveLength(FRAME);

    send({ type: 'frame', pcm: new Float32Array(FRAME), seq: 3 });
    expect(events()).toContainEqual(expect.objectContaining({ type: 'frame', seq: 3 }));

    send({ type: 'dispose' });
    expect(scope.close).toHaveBeenCalledTimes(1);
  });
});
