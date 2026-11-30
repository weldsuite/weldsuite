/**
 * Which engine the microphone runs through (@weldsuite/df3-noise-suppression):
 * RNNoise first, DeepFilterNet3 as soon as it is ready, back to RNNoise when
 * DeepFilterNet fails or can't keep up, and never DeepFilterNet in a browser
 * that can't compile it. Tested here because the package itself has no test
 * runner. Web Audio and the workers are fakes; the worklet's side of a switch
 * is covered in noise-suppression-worklet.test.ts.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NoiseSuppressor, type NoiseEngine } from '@weldsuite/df3-noise-suppression';

interface Posted {
  type: string;
  [key: string]: unknown;
}

class FakeWorker {
  static all: FakeWorker[] = [];
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: ((ev: { message: string }) => void) | null = null;
  readonly posted: Posted[] = [];
  terminated = false;
  constructor(readonly url: string) {
    FakeWorker.all.push(this);
  }
  postMessage(msg: Posted) {
    this.posted.push(msg);
  }
  terminate() {
    this.terminated = true;
  }
  /** The worker answering `init`. */
  ready(engine: NoiseEngine) {
    this.onmessage?.({ data: { type: 'ready', directPort: true, engine } });
  }
  send(data: Posted) {
    this.onmessage?.({ data });
  }
}

class FakeWorkletNode {
  static all: FakeWorkletNode[] = [];
  readonly port = { postMessage: vi.fn(), onmessage: null as unknown, close: vi.fn() };
  constructor() {
    FakeWorkletNode.all.push(this);
  }
  connect<T>(next: T): T {
    return next;
  }
  disconnect() {}
  /** How often the pipeline pointed the worklet at a worker. */
  get connects(): number {
    return this.port.postMessage.mock.calls.filter(([m]) => (m as Posted).type === 'connect').length;
  }
}

function fakeTrack() {
  return { stop: vi.fn(), addEventListener: vi.fn(), readyState: 'live', dispatchEvent: vi.fn() };
}

class FakeAudioContext {
  sampleRate = 48000;
  state = 'running';
  audioWorklet = { addModule: vi.fn(async () => undefined) };
  createMediaStreamSource() {
    return { connect: <T>(next: T) => next, disconnect() {} };
  }
  createMediaStreamDestination() {
    const track = fakeTrack();
    return { stream: { getAudioTracks: () => [track] }, disconnect() {} };
  }
  resume = vi.fn(async () => undefined);
  close = vi.fn(async () => {
    this.state = 'closed';
  });
}

const micStream = () => ({ getAudioTracks: () => [fakeTrack()] }) as unknown as MediaStream;
const workerFor = (url: string) => FakeWorker.all.find((w) => w.url === url);

let wasmCounter = 0;

/** A suppressor with both engines; every test gets its own wasm URL (modules are cached per URL). */
function suppressor(onEngineChange: (engine: NoiseEngine) => void) {
  wasmCounter += 1;
  return new NoiseSuppressor({
    workerUrl: 'rnnoise.js',
    workletUrl: 'worklet.js',
    deepFilter: { workerUrl: 'deepfilter.js', wasmUrl: `deepfilter-${wasmCounter}.wasm` },
    onEngineChange,
  });
}

/** Opens the microphone through `s`, with RNNoise answering as a real worker would. */
async function openMic(s: NoiseSuppressor): Promise<void> {
  const processed = s.process(micStream());
  await vi.waitFor(() => expect(workerFor('rnnoise.js')).toBeDefined());
  workerFor('rnnoise.js')!.ready('rnnoise');
  await processed;
}

beforeEach(() => {
  FakeWorker.all = [];
  FakeWorkletNode.all = [];
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('AudioWorkletNode', FakeWorkletNode);
  vi.stubGlobal('AudioContext', FakeAudioContext);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([0, 97, 115, 109]))));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('noise suppressor · engines', () => {
  it('starts on RNNoise and moves to DeepFilterNet once it has loaded', async () => {
    const module = {} as WebAssembly.Module;
    vi.spyOn(WebAssembly, 'compileStreaming').mockResolvedValue(module);
    const engines: NoiseEngine[] = [];
    const s = suppressor((engine) => engines.push(engine));

    await openMic(s);
    expect(engines).toEqual(['rnnoise']);

    // The compiled module goes to the DeepFilterNet worker in `init`.
    await vi.waitFor(() => expect(workerFor('deepfilter.js')).toBeDefined());
    const deepFilter = workerFor('deepfilter.js')!;
    expect(deepFilter.posted[0]).toMatchObject({ type: 'init', module });

    deepFilter.ready('deepfilter');
    await vi.waitFor(() => expect(engines).toEqual(['rnnoise', 'deepfilter']));
    // The worklet was pointed at RNNoise, then at DeepFilterNet.
    expect(FakeWorkletNode.all[0].connects).toBe(2);
    expect(deepFilter.posted.some((m) => m.type === 'connect')).toBe(true);

    await s.dispose();
  });

  it("goes back to RNNoise when DeepFilterNet can't keep up, tries it again later, then gives up", async () => {
    vi.spyOn(WebAssembly, 'compileStreaming').mockResolvedValue({} as WebAssembly.Module);
    const engines: NoiseEngine[] = [];
    const s = suppressor((engine) => engines.push(engine));
    await openMic(s);
    await vi.waitFor(() => expect(workerFor('deepfilter.js')).toBeDefined());
    const deepFilter = workerFor('deepfilter.js')!;
    deepFilter.ready('deepfilter');
    await vi.waitFor(() => expect(engines).toEqual(['rnnoise', 'deepfilter']));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.useFakeTimers();

    // A busy moment: RNNoise for 30 s, then DeepFilterNet again.
    deepFilter.send({ type: 'overload', rtf: 0.92 });
    expect(engines.at(-1)).toBe('rnnoise');
    expect(FakeWorkletNode.all[0].connects).toBe(3);
    vi.advanceTimersByTime(29_000);
    expect(engines.at(-1)).toBe('rnnoise');
    vi.advanceTimersByTime(1_000);
    expect(engines.at(-1)).toBe('deepfilter');
    expect(deepFilter.terminated).toBe(false);

    // Each retry waits twice as long: 60 s, then 120 s.
    deepFilter.send({ type: 'overload', rtf: 0.92 });
    vi.advanceTimersByTime(60_000);
    expect(engines.at(-1)).toBe('deepfilter');
    deepFilter.send({ type: 'overload', rtf: 0.92 });
    vi.advanceTimersByTime(120_000);
    expect(engines.at(-1)).toBe('deepfilter');

    // A fourth time: RNNoise for the rest of the call, DeepFilterNet's worker stopped.
    deepFilter.send({ type: 'overload', rtf: 0.92 });
    expect(engines.at(-1)).toBe('rnnoise');
    vi.advanceTimersByTime(600_000);
    expect(engines.at(-1)).toBe('rnnoise');
    expect(deepFilter.terminated).toBe(true);
    expect(workerFor('rnnoise.js')!.terminated).toBe(false);

    vi.useRealTimers();
    await s.dispose();
  });

  it('goes back to RNNoise for good when DeepFilterNet fails', async () => {
    vi.spyOn(WebAssembly, 'compileStreaming').mockResolvedValue({} as WebAssembly.Module);
    const engines: NoiseEngine[] = [];
    const s = suppressor((engine) => engines.push(engine));
    await openMic(s);
    await vi.waitFor(() => expect(workerFor('deepfilter.js')).toBeDefined());
    const deepFilter = workerFor('deepfilter.js')!;
    deepFilter.ready('deepfilter');
    await vi.waitFor(() => expect(engines).toEqual(['rnnoise', 'deepfilter']));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    deepFilter.send({ type: 'error', message: 'deepfilter: RuntimeError: unreachable' });

    expect(engines).toEqual(['rnnoise', 'deepfilter', 'rnnoise']);
    // Stopped once the frames it still had in hand are back.
    await vi.waitFor(() => expect(deepFilter.terminated).toBe(true));
    expect(workerFor('rnnoise.js')!.terminated).toBe(false);

    await s.dispose();
  });

  it("stays on RNNoise in a browser that can't compile DeepFilterNet, and doesn't try again", async () => {
    const compile = vi
      .spyOn(WebAssembly, 'compileStreaming')
      .mockRejectedValue(new WebAssembly.CompileError('no SIMD'));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const engines: NoiseEngine[] = [];
    const first = suppressor((engine) => engines.push(engine));
    await openMic(first);
    await vi.waitFor(() => expect(compile).toHaveBeenCalledTimes(1));

    // Another microphone on the same page (same module URL): no second attempt.
    const second = new NoiseSuppressor({
      workerUrl: 'rnnoise.js',
      workletUrl: 'worklet.js',
      deepFilter: { workerUrl: 'deepfilter.js', wasmUrl: `deepfilter-${wasmCounter}.wasm` },
      onEngineChange: (engine) => engines.push(engine),
    });
    const processed = second.process(micStream());
    await vi.waitFor(() => expect(FakeWorker.all.filter((w) => w.url === 'rnnoise.js')).toHaveLength(2));
    FakeWorker.all.filter((w) => w.url === 'rnnoise.js')[1].ready('rnnoise');
    await processed;

    expect(compile).toHaveBeenCalledTimes(1);
    expect(workerFor('deepfilter.js')).toBeUndefined();
    expect(engines).toEqual(['rnnoise', 'rnnoise']);

    await first.dispose();
    await second.dispose();
  });

  it('compiles the module from its bytes when the server sends the wrong content type', async () => {
    vi.spyOn(WebAssembly, 'compileStreaming').mockRejectedValue(new TypeError('Incorrect response MIME type'));
    const compile = vi.spyOn(WebAssembly, 'compile').mockResolvedValue({} as WebAssembly.Module);
    const s = suppressor(() => undefined);
    await openMic(s);

    await vi.waitFor(() => expect(workerFor('deepfilter.js')).toBeDefined());
    expect(compile).toHaveBeenCalledTimes(1);

    await s.dispose();
  });

  it('switching suppression off passes the microphone through, on every pipeline', async () => {
    vi.spyOn(WebAssembly, 'compileStreaming').mockResolvedValue({} as WebAssembly.Module);
    const s = suppressor(() => undefined);
    await openMic(s);

    s.setBypass(true);
    expect(s.bypassed).toBe(true);
    expect(FakeWorkletNode.all[0].port.postMessage).toHaveBeenLastCalledWith({ type: 'set-bypass', bypass: true });

    await s.dispose();
  });
});
