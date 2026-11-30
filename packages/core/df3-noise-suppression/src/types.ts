/**
 * The denoising engines. `deepfilter` (DeepFilterNet3) is the one to use;
 * `rnnoise` runs while it loads, and wherever it can't (no WebAssembly SIMD,
 * a device too slow for it).
 */
export type NoiseEngine = 'rnnoise' | 'deepfilter';

export interface DeepFilterOptions {
  /** The DeepFilterNet worker (`@weldsuite/df3-noise-suppression/deepfilter-worker`). */
  workerUrl: string;
  /** `deepfilter.wasm` (`@weldsuite/df3-noise-suppression/deepfilter.wasm`), served from the app's own origin. */
  wasmUrl: string;
  /** Cap on how much noise is taken out, in dB. Default 100 (no cap). */
  attenLimDb?: number;
}

export interface SuppressorOptions {
  /** The RNNoise worker: the fallback, and what runs until DeepFilterNet is ready. */
  workerUrl: string;
  workletUrl: string;
  /** DeepFilterNet3. Left out, only RNNoise runs. */
  deepFilter?: DeepFilterOptions;
  initialBypass?: boolean;
  logRtf?: boolean;
  /** Called whenever a microphone's pipeline changes engine. */
  onEngineChange?: (engine: NoiseEngine) => void;
}

export type WorkletMessage =
  | { type: 'frame'; pcm: Float32Array; seq: number }
  | { type: 'set-bypass'; bypass: boolean };

export type WorkerMessage =
  | {
      type: 'init';
      logRtf?: boolean;
      /** DeepFilterNet: the module the main thread compiled, or where to fetch it. */
      module?: WebAssembly.Module;
      wasmUrl?: string;
      attenLimDb?: number;
    }
  /** The worklet's other end of a MessageChannel: frames then skip the main thread. */
  | { type: 'connect'; port: MessagePort }
  | { type: 'frame'; pcm: Float32Array; seq: number }
  /** DeepFilterNet only. */
  | { type: 'set-atten-lim'; attenLimDb: number }
  | { type: 'dispose' };

export type WorkerEvent =
  /** `directPort` is set by a worker that accepts `connect`; an older one leaves it out. */
  | { type: 'ready'; directPort?: boolean; engine?: NoiseEngine }
  | { type: 'frame'; pcm: Float32Array; seq: number; processingMs: number }
  /** Real-time factor over the last 100 frames on the direct path (only when `logRtf`). */
  | { type: 'rtf'; mean: number; max: number }
  /** The engine can't keep up with the microphone on this device. */
  | { type: 'overload'; rtf: number }
  | { type: 'error'; message: string };
