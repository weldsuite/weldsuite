import { SAMPLE_RATE } from './constants';
import type { NoiseEngine, SuppressorOptions, WorkerEvent, WorkerMessage } from './types';

// ── DeepFilterNet's module, compiled once per page ─────────────────────────

/**
 * The smallest module that uses a WebAssembly SIMD instruction. A browser
 * that can't validate it can't run `deepfilter.wasm` either, so it never
 * downloads it.
 */
const SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
]);

/**
 * Whether this browser and device should try DeepFilterNet: it needs
 * WebAssembly SIMD, and on fewer than four cores it would compete with the
 * call itself for the CPU. (A device that passes but still can't keep up is
 * caught by the worker's load watchdog.)
 */
export function deepFilterSupported(): boolean {
  try {
    if (typeof WebAssembly !== 'object' || !WebAssembly.validate(SIMD_PROBE)) return false;
  } catch {
    return false;
  }
  const cores = typeof navigator === 'undefined' ? undefined : navigator.hardwareConcurrency;
  return !cores || cores >= 4;
}

const compiled = new Map<string, Promise<WebAssembly.Module>>();

async function compileWasm(url: string): Promise<WebAssembly.Module> {
  if (typeof WebAssembly.compileStreaming === 'function') {
    try {
      return await WebAssembly.compileStreaming(fetch(url));
    } catch (err) {
      // A server that sends the .wasm without `application/wasm` fails the
      // streaming compile; compiling from the bytes still works.
      if (err instanceof WebAssembly.CompileError) throw err;
    }
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`[noise] ${url}: HTTP ${response.status}`);
  return WebAssembly.compile(await response.arrayBuffer());
}

/**
 * Fetches and compiles `deepfilter.wasm`, once per page: every pipeline's
 * worker instantiates the same module. Calling it early (a call ringing, the
 * pre-join screen) gets the download out of the way. A module that doesn't
 * compile is remembered, so the page stays on RNNoise; a failed download is
 * tried again next time.
 */
export function loadDeepFilterModule(wasmUrl: string): Promise<WebAssembly.Module> {
  let module = compiled.get(wasmUrl);
  if (!module) {
    module = compileWasm(wasmUrl);
    compiled.set(wasmUrl, module);
    module.catch((err: unknown) => {
      if (!(err instanceof WebAssembly.CompileError)) compiled.delete(wasmUrl);
    });
  }
  return module;
}

// ── One engine's worker ─────────────────────────────────────────────────────

interface EngineHooks {
  /** A frame denoised on the main-thread relay. */
  onFrame(pcm: Float32Array, processingMs: number): void;
  /** The engine failed after it was ready. */
  onTrouble(engine: EngineWorker, reason: string): void;
  /** The engine can't keep up with the microphone right now. */
  onOverload(engine: EngineWorker, rtf: number): void;
}

/** A denoising Web Worker: RNNoise or DeepFilterNet behind the same protocol. */
class EngineWorker {
  readonly worker: Worker;
  readonly ready: Promise<void>;
  isReady = false;
  /** The worker said (in `ready`) it accepts a direct port from the worklet. */
  takesPort = false;
  private settle: { resolve: () => void; reject: (err: Error) => void } | null = null;
  private troubled = false;

  constructor(
    readonly engine: NoiseEngine,
    url: string,
    init: WorkerMessage,
    private readonly hooks: EngineHooks,
  ) {
    this.ready = new Promise<void>((resolve, reject) => {
      this.settle = { resolve, reject };
    });
    this.worker = new Worker(url, { type: 'module' });
    this.worker.onmessage = (ev: MessageEvent<WorkerEvent>) => this.handle(ev.data);
    this.worker.onerror = (ev: ErrorEvent) => this.fail(ev.message || `${engine} worker failed to load`);
    this.worker.postMessage(init);
  }

  private handle(m: WorkerEvent): void {
    switch (m.type) {
      case 'ready':
        this.isReady = true;
        this.takesPort = !!m.directPort;
        this.settle?.resolve();
        this.settle = null;
        break;
      case 'frame':
        this.hooks.onFrame(m.pcm, m.processingMs);
        break;
      case 'rtf':
        // eslint-disable-next-line no-console
        console.info(`[noise] ${this.engine} RTF over last 1 s — mean ${m.mean.toFixed(3)}, max ${m.max.toFixed(3)}`);
        break;
      case 'overload':
        if (!this.troubled) this.hooks.onOverload(this, m.rtf);
        break;
      case 'error':
        this.fail(m.message);
        break;
      default:
        break;
    }
  }

  /** Before `ready`: rejects it. After: tells the pipeline, once. */
  fail(reason: string): void {
    if (this.settle) {
      this.settle.reject(new Error(`[noise] ${this.engine}: ${reason}`));
      this.settle = null;
      return;
    }
    if (this.troubled) return;
    this.troubled = true;
    this.hooks.onTrouble(this, reason);
  }

  dispose(): void {
    this.settle?.reject(new Error('[noise] pipeline disposed while preparing'));
    this.settle = null;
    this.troubled = true;
    try {
      this.worker.postMessage({ type: 'dispose' } satisfies WorkerMessage);
    } catch {
      /* already gone */
    }
    this.worker.terminate();
  }
}

/** How long a replaced engine's worker lives on, so frames it is still processing come back. */
const RETIRE_DELAY_MS = 250;
/**
 * Frames of output headroom the worklet keeps per engine. RNNoise answers in
 * well under a millisecond; DeepFilterNet takes 2–3 ms a frame but now and
 * then a whole 10 ms one, which a single frame of headroom plays as a gap.
 */
const JITTER_FRAMES: Record<NoiseEngine, number> = { rnnoise: 1, deepfilter: 2 };
/**
 * After DeepFilterNet couldn't keep up, the microphone goes back to it this
 * long later (doubling each time), since a busy moment (a build, a screen
 * share starting) is not a slow device. After MAX_DEEPFILTER_RETRIES it
 * stays on RNNoise for the rest of the call.
 */
const DEEPFILTER_RETRY_MS = 30_000;
const MAX_DEEPFILTER_RETRIES = 3;

// ── One microphone's pipeline ───────────────────────────────────────────────

/**
 * One AudioWorklet ↔ Web Worker graph for one input stream.
 *
 * The worklet buffers 480-sample frames and hands them to a worker over a
 * direct MessageChannel (the main thread relays them only for an older
 * worklet). Two workers can sit behind it: RNNoise, ready within
 * milliseconds, and DeepFilterNet, which loads in the background (its module
 * is compiled once per page, then the model is built in the worker). The
 * microphone starts on whichever is ready, and moves to DeepFilterNet as soon
 * as it is; the worklet crossfades the switch. If DeepFilterNet fails, the
 * pipeline goes back to RNNoise, which stays up for that; if it can't keep
 * up, back to RNNoise for a while (see DEEPFILTER_RETRY_MS).
 */
class SuppressionPipeline {
  private audioContext: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private destinationNode: MediaStreamAudioDestinationNode | null = null;
  private rnnoise: EngineWorker | null = null;
  private deepFilter: EngineWorker | null = null;
  private active: EngineWorker | null = null;
  private deepFilterRetries = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private rtfWindow: number[] = [];
  private inputTracks: MediaStreamTrack[] = [];
  private disposed = false;
  private preparing: Promise<void> | null = null;
  private readonly hooks: EngineHooks = {
    onFrame: (pcm, processingMs) => {
      this.workletNode?.port.postMessage({ type: 'processed-frame', pcm }, [pcm.buffer]);
      if (this.logRtf) this.recordRtf(processingMs);
    },
    onTrouble: (engine, reason) => this.onTrouble(engine, reason),
    onOverload: (engine, rtf) => this.onOverload(engine, rtf),
  };

  constructor(
    private readonly options: SuppressorOptions,
    private readonly logRtf: boolean,
  ) {}

  /**
   * Builds everything that does not need the microphone: the AudioContext,
   * the worklet module and the RNNoise worker, and starts DeepFilterNet
   * loading. This is most of the pipeline's start-up time, so it can run
   * ahead (see `NoiseSuppressor.warm`) while the mic is still being opened.
   * Idempotent.
   */
  prepare(): Promise<void> {
    this.preparing ??= this.build();
    return this.preparing;
  }

  private async build(): Promise<void> {
    this.audioContext = new AudioContext({ sampleRate: SAMPLE_RATE });
    if (this.audioContext.sampleRate !== SAMPLE_RATE) {
      // eslint-disable-next-line no-console
      console.warn(
        `[noise] AudioContext sampleRate is ${this.audioContext.sampleRate}, expected ${SAMPLE_RATE}. ` +
          'Output quality will degrade — browsers that ignore the sampleRate hint need a resampler.',
      );
    }
    this.loadDeepFilter();
    await this.audioContext.audioWorklet.addModule(this.options.workletUrl);
    // Disposed while warming up (the call never started): build nothing more.
    if (this.disposed) throw new Error('[noise] pipeline disposed while preparing');
    this.rnnoise = new EngineWorker('rnnoise', this.options.workerUrl, { type: 'init', logRtf: this.logRtf }, this.hooks);
    await this.rnnoise.ready;
  }

  /** DeepFilterNet in the background: the microphone moves to it once it is ready. */
  private loadDeepFilter(): void {
    const options = this.options.deepFilter;
    if (!options || !deepFilterSupported()) return;
    loadDeepFilterModule(options.wasmUrl).then(
      (module) => {
        if (this.disposed) return;
        const worker = new EngineWorker(
          'deepfilter',
          options.workerUrl,
          { type: 'init', logRtf: this.logRtf, module, attenLimDb: options.attenLimDb },
          this.hooks,
        );
        this.deepFilter = worker;
        worker.ready.then(
          () => {
            if (this.workletNode && this.deepFilter === worker) this.use(worker);
          },
          (err: unknown) => {
            if (this.disposed) return;
            // eslint-disable-next-line no-console
            console.warn('[noise] DeepFilterNet did not start, staying on RNNoise:', err);
            this.retire(worker);
          },
        );
      },
      (err: unknown) => {
        // eslint-disable-next-line no-console
        if (!this.disposed) console.warn('[noise] DeepFilterNet unavailable, staying on RNNoise:', err);
      },
    );
  }

  async start(inputStream: MediaStream, bypass: boolean): Promise<MediaStream> {
    await this.prepare();
    if (this.disposed || !this.audioContext || !this.rnnoise) {
      throw new Error('[noise] pipeline was disposed before it started');
    }
    // A context built ahead of the user's click may have started suspended.
    if (this.audioContext.state === 'suspended') void this.audioContext.resume().catch(() => undefined);

    this.sourceNode = this.audioContext.createMediaStreamSource(inputStream);
    this.workletNode = new AudioWorkletNode(this.audioContext, 'df3-processor', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
    });
    this.destinationNode = this.audioContext.createMediaStreamDestination();
    this.setBypass(bypass);

    // The main-thread relay, only used by an older worklet that ignores
    // `connect`: frames go to whichever engine is active.
    this.workletNode.port.onmessage = (ev) => {
      const m = ev.data as { type: string; pcm: Float32Array; seq: number };
      if (m.type === 'capture-frame' && this.active) {
        this.active.worker.postMessage({ type: 'frame', pcm: m.pcm, seq: m.seq }, [m.pcm.buffer]);
      }
    };

    this.use(this.deepFilter?.isReady ? this.deepFilter : this.rnnoise);

    this.sourceNode.connect(this.workletNode).connect(this.destinationNode);
    // Only take ownership of the raw mic once the graph is live: if start()
    // throws, the caller falls back to the raw stream, which must stay usable.
    this.inputTracks = inputStream.getAudioTracks();
    return this.destinationNode.stream;
  }

  /**
   * Points the worklet at `engine`'s worker over a fresh channel. Frames the
   * previous engine is still processing still arrive on its old port; the
   * worklet plays them, ignores any that come back after the new engine's
   * first frame, and crossfades between the two.
   */
  private use(engine: EngineWorker): void {
    if (this.disposed || !this.workletNode || this.active === engine) return;
    this.active = engine;
    if (engine.takesPort) {
      const channel = new MessageChannel();
      engine.worker.postMessage({ type: 'connect', port: channel.port1 } satisfies WorkerMessage, [channel.port1]);
      this.workletNode.port.postMessage(
        { type: 'connect', port: channel.port2, jitterFrames: JITTER_FRAMES[engine.engine] },
        [channel.port2],
      );
    }
    // eslint-disable-next-line no-console
    if (this.logRtf) console.info(`[noise] microphone on ${engine.engine}`);
    this.options.onEngineChange?.(engine.engine);
  }

  private onTrouble(engine: EngineWorker, reason: string): void {
    if (this.disposed) return;
    if (engine === this.deepFilter) {
      // eslint-disable-next-line no-console
      console.warn(`[noise] DeepFilterNet ${reason}; back to RNNoise`);
      if (this.rnnoise) this.use(this.rnnoise);
      this.retire(engine);
      return;
    }
    // RNNoise failing mid-call: say so; there is nothing lighter to go to.
    // eslint-disable-next-line no-console
    console.error(`[noise] ${engine.engine}: ${reason}`);
  }

  /**
   * DeepFilterNet can't keep up: RNNoise for now, DeepFilterNet again later.
   * Its worker stays up (idle) for that, until the retries run out.
   */
  private onOverload(engine: EngineWorker, rtf: number): void {
    if (this.disposed || engine !== this.deepFilter || this.active !== engine || !this.rnnoise) return;
    this.use(this.rnnoise);
    if (this.deepFilterRetries >= MAX_DEEPFILTER_RETRIES) {
      // eslint-disable-next-line no-console
      console.warn(`[noise] DeepFilterNet can't keep up on this device (RTF ${rtf.toFixed(2)}); RNNoise for this call`);
      this.retire(engine);
      return;
    }
    const delay = DEEPFILTER_RETRY_MS * 2 ** this.deepFilterRetries;
    this.deepFilterRetries += 1;
    // eslint-disable-next-line no-console
    console.warn(`[noise] DeepFilterNet can't keep up (RTF ${rtf.toFixed(2)}); RNNoise for ${delay / 1000} s`);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.deepFilter === engine) this.use(engine);
    }, delay);
  }

  /** Stops a worker the microphone no longer uses, once its last frames are back. */
  private retire(engine: EngineWorker): void {
    if (this.deepFilter === engine) this.deepFilter = null;
    setTimeout(() => engine.dispose(), RETIRE_DELAY_MS);
  }

  setBypass(bypass: boolean): void {
    this.workletNode?.port.postMessage({ type: 'set-bypass', bypass });
  }

  private recordRtf(processingMs: number): void {
    const frameMs = 10;
    const rtf = processingMs / frameMs;
    this.rtfWindow.push(rtf);
    if (this.rtfWindow.length >= 100) {
      const mean = this.rtfWindow.reduce((a, b) => a + b, 0) / this.rtfWindow.length;
      const max = Math.max(...this.rtfWindow);
      // eslint-disable-next-line no-console
      console.info(`[noise] RTF over last 1 s — mean ${mean.toFixed(3)}, max ${max.toFixed(3)}`);
      this.rtfWindow = [];
    }
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.workletNode?.port.close();
    try {
      this.sourceNode?.disconnect();
      this.workletNode?.disconnect();
      this.destinationNode?.disconnect();
    } catch {
      /* node already detached */
    }
    this.rnnoise?.dispose();
    this.deepFilter?.dispose();
    this.rnnoise = null;
    this.deepFilter = null;
    this.active = null;
    if (this.audioContext && this.audioContext.state !== 'closed') {
      await this.audioContext.close();
    }
    this.audioContext = null;
    this.sourceNode = null;
    this.workletNode = null;
    this.destinationNode = null;
    // Release the raw microphone, otherwise the OS mic indicator stays on
    // after the user leaves the meeting.
    for (const track of this.inputTracks) {
      try {
        track.stop();
      } catch {
        /* already stopped */
      }
    }
    this.inputTracks = [];
  }
}

/**
 * Turns raw microphone streams into noise-suppressed ones that can be handed
 * to the call client (directly, or through `installGetUserMediaPatch`).
 *
 * Every `process()` call gets its own pipeline. RTK acquires the mic more than
 * once per call (it re-acquires when the track's device isn't in its device
 * list, when it thinks the track is silent, on device switches) and keeps
 * using whichever track it settled on, so one pipeline must never tear down
 * another: doing so left RTK holding a track that was still `live` but
 * permanently silent, which no mute/unmute could bring back. A pipeline is
 * released when the track it produced is stopped, and `dispose()` releases
 * whatever is left.
 *
 * A SAB ring buffer is a future optimisation (requires COOP/COEP — see README).
 */
export class NoiseSuppressor {
  private readonly pipelines = new Set<SuppressionPipeline>();
  /** Built ahead by `warm()`, handed to the next `process()`. Not in `pipelines` until then. */
  private warmPipeline: SuppressionPipeline | null = null;
  private bypass: boolean;
  private readonly logRtf: boolean;

  constructor(private readonly options: SuppressorOptions) {
    this.bypass = options.initialBypass ?? false;
    this.logRtf = options.logRtf ?? false;
  }

  /**
   * Start building the next pipeline now, so the first `process()` (RTK opening
   * the mic as it joins) only has to connect the stream instead of loading the
   * worklet and the workers first. Call it from the user's click, not before:
   * it creates an AudioContext. A failed warm-up is dropped and `process()`
   * builds a pipeline the usual way.
   */
  warm(): void {
    if (this.warmPipeline) return;
    const pipeline = new SuppressionPipeline(this.options, this.logRtf);
    this.warmPipeline = pipeline;
    pipeline.prepare().catch((err) => {
      // eslint-disable-next-line no-console
      console.warn('[noise] warm-up failed, the mic will build its own pipeline:', err);
      if (this.warmPipeline === pipeline) this.warmPipeline = null;
      pipeline.dispose().catch(() => undefined);
    });
  }

  /** Processes the stream's audio tracks; video tracks are ignored. */
  async process(inputStream: MediaStream): Promise<MediaStream> {
    const pipeline = this.warmPipeline ?? new SuppressionPipeline(this.options, this.logRtf);
    this.warmPipeline = null;
    this.pipelines.add(pipeline);
    let output: MediaStream;
    try {
      output = await pipeline.start(inputStream, this.bypass);
    } catch (err) {
      this.release(pipeline);
      throw err;
    }
    // RTK stops the tracks it discards, so stopping the processed track is the
    // signal to free its pipeline (and the raw mic behind it).
    const outputTracks = output.getAudioTracks();
    for (const track of outputTracks) {
      const stopTrack = track.stop.bind(track);
      track.stop = () => {
        stopTrack();
        this.release(pipeline);
      };
    }
    // The WebAudio output track never ends on its own. When the raw mic ends
    // (the user revokes microphone access in the browser, the device is
    // unplugged), end the processed track too and fire `ended` like a real
    // mic track would, so RTK drops it and acquires a fresh mic instead of
    // holding a `live` track that stays silent for the rest of the call.
    const onInputEnded = () => {
      for (const track of outputTracks) {
        if (track.readyState === 'ended') continue;
        track.stop();
        track.dispatchEvent(new Event('ended'));
      }
    };
    for (const input of inputStream.getAudioTracks()) {
      input.addEventListener('ended', onInputEnded, { once: true });
    }
    return output;
  }

  /** Whether suppression is switched off (the microphone passes through untouched). */
  get bypassed(): boolean {
    return this.bypass;
  }

  setBypass(bypass: boolean): void {
    this.bypass = bypass;
    for (const pipeline of this.pipelines) pipeline.setBypass(bypass);
  }

  private release(pipeline: SuppressionPipeline): void {
    if (!this.pipelines.delete(pipeline)) return;
    pipeline.dispose().catch((err) => {
      // eslint-disable-next-line no-console
      console.warn('[noise] pipeline dispose error:', err);
    });
  }

  async dispose(): Promise<void> {
    const pipelines = [...this.pipelines];
    if (this.warmPipeline) pipelines.push(this.warmPipeline);
    this.warmPipeline = null;
    this.pipelines.clear();
    await Promise.all(pipelines.map((pipeline) => pipeline.dispose()));
  }
}
