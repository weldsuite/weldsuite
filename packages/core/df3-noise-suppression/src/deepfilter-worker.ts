/// <reference lib="webworker" />
/**
 * DeepFilterNet3 Web Worker. Same protocol as the RNNoise worker (`init` →
 * `ready`, `connect`, `frame`, `dispose`), so the worklet and the pipeline
 * don't care which engine sits behind the port.
 *
 * The engine is upstream libDF compiled to WebAssembly (`deepfilter/` in this
 * package, built into `deepfilter.wasm` with the DeepFilterNet3 model
 * embedded): its STFT, features, the three networks on tract, deep filtering
 * and inverse STFT. There is no DSP of our own here, only frames in and out.
 * The main thread compiles the module once per page and hands it over in
 * `init`, so a worker only instantiates it and builds the model.
 *
 * Its frame is the model's hop: 480 samples at 48 kHz, the worklet's frame.
 *
 * LOAD WATCHDOG: a frame takes a few milliseconds of the 10 ms it covers. A
 * device that can't keep up lets frames pile up, which is heard as delay and
 * then as gaps, so after a second over OVERLOAD_RTF on average (twice in a
 * row, or once over 1) the worker reports `overload`; the pipeline then goes
 * back to RNNoise for a while, and reconnects this worker to try again.
 */
import { FRAME_SIZE } from './constants';
import type { WorkerEvent, WorkerMessage } from './types';

declare const self: DedicatedWorkerGlobalScope;

/** What `deepfilter/src/lib.rs` exports. Pointers are byte offsets into `memory`. */
interface DeepFilterExports {
  memory: WebAssembly.Memory;
  df_new(attenLimDb: number): number;
  df_frame_length(st: number): number;
  df_input(st: number): number;
  df_output(st: number): number;
  df_process(st: number): number;
  df_set_atten_lim(st: number, attenLimDb: number): void;
  df_free(st: number): void;
}

/** No cap on how much noise is removed (libDF's default). */
const DEFAULT_ATTEN_LIM_DB = 100;
/** Frames per watchdog window (1 s). */
const WINDOW_FRAMES = 100;
/** Average real-time factor above which two windows in a row count as overload. */
const OVERLOAD_RTF = 0.7;
/** Windows skipped while the JIT warms up. */
const WARMUP_WINDOWS = 1;

let df: DeepFilterExports | null = null;
let state = 0;
let frameLength = 0;
let failed = false;
let logRtf = false;
let windowMs = 0;
let windowMax = 0;
let windowFrames = 0;
let windowsSeen = 0;
let hotWindows = 0;
let overloadReported = false;

function post(msg: WorkerEvent, transfer: Transferable[] = []): void {
  self.postMessage(msg, transfer);
}

async function instantiate(source: WebAssembly.Module | string): Promise<DeepFilterExports> {
  if (typeof source !== 'string') {
    return (await WebAssembly.instantiate(source, {})).exports as unknown as DeepFilterExports;
  }
  const response = await fetch(source);
  if (!response.ok) throw new Error(`deepfilter.wasm: HTTP ${response.status}`);
  const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), {});
  return instance.exports as unknown as DeepFilterExports;
}

async function init(msg: Extract<WorkerMessage, { type: 'init' }>): Promise<void> {
  const source = msg.module ?? msg.wasmUrl;
  if (!source) throw new Error('deepfilter worker: no module or wasmUrl in init');
  const exports = await instantiate(source);
  const st = exports.df_new(msg.attenLimDb ?? DEFAULT_ATTEN_LIM_DB);
  if (!st) throw new Error('deepfilter worker: the model could not be loaded');
  const n = exports.df_frame_length(st);
  if (n !== FRAME_SIZE) {
    exports.df_free(st);
    throw new Error(`deepfilter expects ${n}-sample frames, the worklet emits ${FRAME_SIZE}`);
  }
  df = exports;
  state = st;
  frameLength = n;
  post({ type: 'ready', directPort: true, engine: 'deepfilter' });
}

/**
 * Denoises one frame in place (the worklet transferred it, so it is ours to
 * send back). After a trap the model is in an unknown state: frames then pass
 * through untouched until the pipeline switches engines.
 */
function denoise(pcm: Float32Array): number {
  if (!df || failed) return 0;
  const t0 = performance.now();
  try {
    const n = Math.min(pcm.length, frameLength);
    const input = new Float32Array(df.memory.buffer, df.df_input(state), frameLength);
    input.set(pcm.subarray(0, n));
    if (n < frameLength) input.fill(0, n);
    df.df_process(state);
    pcm.set(new Float32Array(df.memory.buffer, df.df_output(state), n));
  } catch (e) {
    failed = true;
    post({ type: 'error', message: `deepfilter: ${String((e as Error)?.message ?? e)}` });
  }
  const processingMs = performance.now() - t0;
  watch(processingMs);
  return processingMs;
}

/** The load watchdog and, with `logRtf`, the once-a-second RTF summary. */
function watch(processingMs: number): void {
  windowMs += processingMs;
  windowMax = Math.max(windowMax, processingMs);
  if (++windowFrames < WINDOW_FRAMES) return;
  const mean = windowMs / windowFrames / 10;
  const max = windowMax / 10;
  windowMs = 0;
  windowMax = 0;
  windowFrames = 0;
  if (logRtf) post({ type: 'rtf', mean, max });
  if (++windowsSeen <= WARMUP_WINDOWS || overloadReported) return;
  hotWindows = mean > OVERLOAD_RTF ? hotWindows + 1 : 0;
  if (mean > 1 || hotWindows >= 2) {
    overloadReported = true;
    post({ type: 'overload', rtf: mean });
  }
}

/** A fresh watchdog: after a reconnect it judges this device anew. */
function resetWatchdog(): void {
  windowMs = 0;
  windowMax = 0;
  windowFrames = 0;
  windowsSeen = 0;
  hotWindows = 0;
  overloadReported = false;
}

/**
 * Denoise worklet frames arriving on `port` and send them straight back on
 * it. A second `connect` is the pipeline trying DeepFilterNet again after an
 * overload.
 */
function connectWorklet(port: MessagePort): void {
  resetWatchdog();
  port.onmessage = (ev: MessageEvent<{ type: string; pcm: Float32Array }>) => {
    if (ev.data.type !== 'capture-frame') return;
    const { pcm } = ev.data;
    denoise(pcm);
    port.postMessage({ type: 'processed-frame', pcm }, [pcm.buffer]);
  };
}

function dispose(): void {
  if (df && state) df.df_free(state);
  df = null;
  state = 0;
  self.close();
}

self.onmessage = (ev: MessageEvent<WorkerMessage>) => {
  const msg = ev.data;
  if (msg.type === 'init') {
    logRtf = !!msg.logRtf;
    init(msg).catch((e: unknown) => post({ type: 'error', message: String((e as Error)?.message ?? e) }));
  } else if (msg.type === 'connect') {
    connectWorklet(msg.port);
  } else if (msg.type === 'frame') {
    // The main-thread relay, for a worklet without the direct port.
    const processingMs = denoise(msg.pcm);
    post({ type: 'frame', pcm: msg.pcm, seq: msg.seq, processingMs }, [msg.pcm.buffer]);
  } else if (msg.type === 'set-atten-lim') {
    if (df && state) df.df_set_atten_lim(state, msg.attenLimDb);
  } else if (msg.type === 'dispose') {
    dispose();
  }
};
