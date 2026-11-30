/**
 * The DeepFilterNet worker, mostly with the real `wasm/deepfilter.wasm`: it
 * builds the model, cleans the frames the worklet sends over its port, says
 * when it can't keep up (and judges anew after a reconnect), and reports what
 * goes wrong instead of breaking the microphone. Failures the real model
 * can't be made to produce (a trap mid-call, a wrong frame size) use fake
 * module exports.
 */

import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, describe, expect, it, vi, type Mock } from 'vitest';
import type { WorkerEvent, WorkerMessage } from '../src/types';

const FRAME = 480;
const wasmBytes = readFileSync(new URL('../wasm/deepfilter.wasm', import.meta.url));
let realModule: WebAssembly.Module;

beforeAll(async () => {
  realModule = await WebAssembly.compile(wasmBytes);
});

interface FakeScope {
  onmessage: ((ev: { data: WorkerMessage }) => void) | null;
  postMessage: Mock;
  close: Mock;
}

let scope: FakeScope;

/** A fresh copy of the worker module (it keeps the model in module state). */
async function startWorker(): Promise<void> {
  vi.resetModules();
  scope = { onmessage: null, postMessage: vi.fn(), close: vi.fn() };
  vi.stubGlobal('self', scope);
  await import('../src/deepfilter-worker');
}

const send = (msg: WorkerMessage) => scope.onmessage?.({ data: msg });
const events = () => scope.postMessage.mock.calls.map(([event]) => event as WorkerEvent);
const eventsOf = <T extends WorkerEvent['type']>(type: T) =>
  events().filter((event): event is Extract<WorkerEvent, { type: T }> => event.type === type);

/** Sends `init` and waits for the worker's answer, ready or error. */
async function init(extra: Partial<Extract<WorkerMessage, { type: 'init' }>> = {}): Promise<void> {
  send({ type: 'init', module: realModule, ...extra });
  await vi.waitFor(() => expect(events().some((e) => e.type === 'ready' || e.type === 'error')).toBe(true));
}

/** The worklet's end of the direct channel. */
function connectWorklet() {
  const port = { onmessage: null as ((ev: { data: unknown }) => void) | null, postMessage: vi.fn() };
  send({ type: 'connect', port: port as unknown as MessagePort });
  return {
    /** One frame through the worker; returns what came back. */
    frame(pcm: Float32Array): Float32Array {
      port.onmessage?.({ data: { type: 'capture-frame', pcm } });
      return (port.postMessage.mock.calls.at(-1)![0] as { pcm: Float32Array }).pcm;
    },
  };
}

/** Seeded white noise, so every run hears the same. */
function noise(seed: number, amplitude: number): Float32Array {
  let s = seed;
  const out = new Float32Array(FRAME);
  for (let i = 0; i < FRAME; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    out[i] = ((s / 2 ** 32) * 2 - 1) * amplitude;
  }
  return out;
}

const rms = (frames: Float32Array[]) => {
  let e = 0;
  let n = 0;
  for (const f of frames) for (const v of f) (e += v * v), n++;
  return Math.sqrt(e / n);
};

/** Module exports standing in for deepfilter.wasm. */
function fakeExports(overrides: Record<string, unknown> = {}) {
  return {
    memory: new WebAssembly.Memory({ initial: 1 }),
    df_new: vi.fn(() => 8),
    df_frame_length: vi.fn(() => FRAME),
    df_input: vi.fn(() => 64),
    df_output: vi.fn(() => 64 + FRAME * 4),
    df_process: vi.fn(() => 0),
    df_set_atten_lim: vi.fn(),
    df_free: vi.fn(),
    ...overrides,
  };
}

function useFakeModule(exports: ReturnType<typeof fakeExports>) {
  vi.spyOn(WebAssembly, 'instantiate').mockResolvedValue({ exports } as unknown as WebAssembly.Instance);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('deepfilter worker · the real model', () => {
  it('builds the model and says it takes frames over a direct port', async () => {
    await startWorker();
    await init();
    expect(eventsOf('ready')).toEqual([{ type: 'ready', directPort: true, engine: 'deepfilter' }]);
  });

  it('takes the noise out of what the worklet sends', async () => {
    await startWorker();
    await init();
    const worklet = connectWorklet();

    const inputs: Float32Array[] = [];
    const outputs: Float32Array[] = [];
    for (let i = 0; i < 200; i++) {
      const input = noise(i + 1, 0.1);
      inputs.push(input.slice());
      outputs.push(worklet.frame(input).slice());
    }

    expect(outputs.every((f) => f.length === FRAME)).toBe(true);
    // Settled (past the model's lookahead): more than 20 dB quieter.
    expect(rms(outputs.slice(-100))).toBeLessThan(rms(inputs.slice(-100)) / 10);
    expect(eventsOf('error')).toEqual([]);
  });

  it('answers frames relayed by the main thread too', async () => {
    await startWorker();
    await init();
    send({ type: 'frame', pcm: noise(7, 0.1), seq: 41 });
    const [frame] = eventsOf('frame');
    expect(frame).toMatchObject({ type: 'frame', seq: 41 });
    expect(frame.pcm).toHaveLength(FRAME);
    expect(frame.processingMs).toBeGreaterThanOrEqual(0);
  });

  it('loads the module from its URL when no compiled module is handed over', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(wasmBytes)));
    await startWorker();
    await init({ module: undefined, wasmUrl: '/deepfilter.wasm' });
    expect(eventsOf('ready')).toHaveLength(1);
  });

  it("reports overload once it can't keep up, and judges anew after a reconnect", async () => {
    await startWorker();
    await init({ logRtf: true });
    // Every frame now appears to take 9 of its 10 ms.
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => (now += 9));

    let worklet = connectWorklet();
    for (let i = 0; i < 250; i++) worklet.frame(noise(i + 1, 0.05));
    expect(eventsOf('overload')).toHaveLength(0); // the first second is warm-up, then two in a row
    for (let i = 0; i < 150; i++) worklet.frame(noise(i + 1, 0.05));
    expect(eventsOf('overload')).toEqual([{ type: 'overload', rtf: 0.9 }]);
    for (let i = 0; i < 300; i++) worklet.frame(noise(i + 1, 0.05));
    expect(eventsOf('overload')).toHaveLength(1); // said once
    expect(eventsOf('rtf').length).toBeGreaterThanOrEqual(6);

    // The pipeline tries again later: a new connection, a fresh verdict.
    worklet = connectWorklet();
    for (let i = 0; i < 300; i++) worklet.frame(noise(i + 1, 0.05));
    expect(eventsOf('overload')).toHaveLength(2);
  });

  it('frees the model when disposed', async () => {
    await startWorker();
    await init();
    send({ type: 'dispose' });
    expect(scope.close).toHaveBeenCalledTimes(1);
  });
});

describe('deepfilter worker · when something is wrong', () => {
  it('says so when init has neither a module nor a URL', async () => {
    await startWorker();
    await init({ module: undefined });
    expect(eventsOf('error')[0].message).toMatch(/no module or wasmUrl/);
  });

  it('says so when the module cannot be downloaded', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('missing', { status: 404 })));
    await startWorker();
    await init({ module: undefined, wasmUrl: '/deepfilter.wasm' });
    expect(eventsOf('error')[0].message).toMatch(/HTTP 404/);
  });

  it('says so when the model does not load', async () => {
    useFakeModule(fakeExports({ df_new: vi.fn(() => 0) }));
    await startWorker();
    await init();
    expect(eventsOf('error')[0].message).toMatch(/model could not be loaded/);
  });

  it('refuses a model whose frame is not the worklet frame', async () => {
    const exports = fakeExports({ df_frame_length: vi.fn(() => 256) });
    useFakeModule(exports);
    await startWorker();
    await init();
    expect(eventsOf('error')[0].message).toMatch(/expects 256-sample frames/);
    expect(exports.df_free).toHaveBeenCalledWith(8);
  });

  it('passes the microphone through after a trap, and reports it once', async () => {
    const exports = fakeExports({
      df_process: vi.fn(() => {
        throw new WebAssembly.RuntimeError('unreachable');
      }),
    });
    useFakeModule(exports);
    await startWorker();
    await init();
    const worklet = connectWorklet();

    const first = noise(3, 0.2);
    expect(Array.from(worklet.frame(first.slice()))).toEqual(Array.from(first));
    const second = noise(4, 0.2);
    expect(Array.from(worklet.frame(second.slice()))).toEqual(Array.from(second));

    expect(eventsOf('error')).toEqual([{ type: 'error', message: 'deepfilter: unreachable' }]);
    expect(exports.df_process).toHaveBeenCalledTimes(1);
  });

  it('changes the attenuation limit on request', async () => {
    const exports = fakeExports();
    useFakeModule(exports);
    await startWorker();
    await init({ attenLimDb: 40 });
    expect(exports.df_new).toHaveBeenCalledWith(40);
    send({ type: 'set-atten-lim', attenLimDb: 20 });
    expect(exports.df_set_atten_lim).toHaveBeenCalledWith(8, 20);
  });
});
