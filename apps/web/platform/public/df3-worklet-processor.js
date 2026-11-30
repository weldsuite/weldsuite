/*
 * AudioWorkletProcessor for the noise suppressor (engine-agnostic).
 *
 * Buffers input into 480-sample frames (10 ms @ 48 kHz), hands them to the
 * denoising Web Worker and emits the processed frames back onto the output.
 * Denoising runs in the worker, not here — the worklet render thread stays
 * free of the wasm module and its heap.
 *
 * DIRECT PORT: the main thread connects this worklet to the worker with a
 * MessageChannel (`connect`), so frames go worklet ↔ worker without touching
 * the main thread. Relaying every frame through the main thread made the
 * audio wait whenever the page was busy (a long render, GC, a background
 * tab), which is heard as the voice lagging. Without a `connect` (an older
 * main bundle, or a worker that cannot take a port) frames still go through
 * `this.port`, as before.
 *
 * JITTER BUFFER: The worker returns frames asynchronously. Without a pre-buffer
 * the queue runs dry every 10 ms (creating 100 Hz "bubbling"). We hold output
 * until JITTER_FRAMES * 480 samples are queued, giving the worker headroom.
 *
 * LATENCY CAP: output plays at exactly the rate input arrives, so anything
 * that piles up in the queue (frames delivered in a burst after a stall) would
 * stay as extra delay for the rest of the call. Beyond MAX_QUEUED_FRAMES the
 * oldest frames are dropped: a 10 ms skip once, instead of a voice that lags
 * further behind with every hiccup.
 *
 * SWITCHING ENGINES: a second `connect` moves the worklet to another worker
 * (RNNoise to DeepFilterNet once that has loaded, or back when a device can't
 * keep up). Frames are tagged with the connection they came back on. The old
 * worker's frames still in flight play until the new engine's first frame
 * arrives; any of them arriving later are dropped rather than played out of
 * order. The last old frame fades out and the first new one fades in, so the
 * switch is not heard as a click.
 *
 * Each connection says how many frames of headroom its engine needs
 * (`jitterFrames`): RNNoise answers in well under a millisecond, but
 * DeepFilterNet now and then takes a whole 10 ms frame, which one frame of
 * headroom would play as a gap. Moving to an engine that needs more, the
 * extra frames go in as silence between the fade-out and the fade-in.
 */

const FRAME_SIZE = 480;
const JITTER_FRAMES = 1; // default: pre-buffer this many frames before starting output
const MAX_EXTRA_FRAMES = 2; // past jitter + this (30 ms by default), drop the oldest frames

/** Multiplies `pcm` by a linear ramp: up from silence, or down to it. */
function ramp(pcm, up) {
  const n = pcm.length;
  for (let i = 0; i < n; i++) pcm[i] *= up ? i / n : 1 - i / n;
}

class DF3Processor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._inBuf = new Float32Array(FRAME_SIZE);
    this._inIdx = 0;
    this._outQueue = [];
    this._outPartial = null;
    this._outPartialIdx = 0;
    this._bypass = false;
    this._seq = 0;
    // Jitter buffer: track total queued samples and whether playback has started.
    this._queuedSamples = 0;
    this._started = false;
    /** The worker's end of the direct channel, once connected. */
    this._workerPort = null;
    /** Connections so far; frames carry the one they came back on (0: the main-thread relay). */
    this._generation = 0;
    /** The connection of the newest frame queued. */
    this._queuedGeneration = 0;
    /** Frames of headroom the current engine needs, and what each connection asked for. */
    this._jitterFrames = JITTER_FRAMES;
    this._jitterByGeneration = new Map();
    this.port.onmessage = (ev) => {
      const m = ev.data;
      if (m.type === 'processed-frame') {
        this._enqueue(m.pcm, this._queuedGeneration);
      } else if (m.type === 'set-bypass') {
        this._bypass = !!m.bypass;
      } else if (m.type === 'connect' && m.port) {
        const generation = ++this._generation;
        this._jitterByGeneration.set(generation, m.jitterFrames || JITTER_FRAMES);
        this._workerPort = m.port;
        // The previous port keeps its handler: its frames in flight still come back.
        this._workerPort.onmessage = (portEv) => {
          if (portEv.data.type === 'processed-frame') this._enqueue(portEv.data.pcm, generation);
        };
      }
    };
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input?.[0] || !output?.[0]) return true;

    const inCh = input[0];
    const outCh = output[0];

    if (this._bypass) {
      outCh.set(inCh);
      return true;
    }

    this._captureInput(inCh);

    // Jitter buffer: wait until we have at least jitterFrames * FRAME_SIZE
    // samples queued before starting playback. After that, play continuously.
    if (!this._started) {
      if (this._queuedSamples < this._jitterFrames * FRAME_SIZE) {
        outCh.fill(0);
        return true;
      }
      this._started = true;
    }

    this._drainOutput(outCh);
    return true;
  }

  _enqueue(pcm, generation) {
    // A late frame from the engine the worklet has already left.
    if (generation < this._queuedGeneration) return;
    if (generation > this._queuedGeneration) {
      const jitter = this._jitterByGeneration.get(generation) || JITTER_FRAMES;
      // The new engine's first frame: crossfade, unless nothing played yet.
      if (this._started) {
        const last = this._outQueue[this._outQueue.length - 1];
        if (last) ramp(last, false);
        ramp(pcm, true);
        // More headroom for this engine: silence while the old one fades out.
        for (let k = this._jitterFrames; k < jitter; k++) this._push(new Float32Array(FRAME_SIZE));
      }
      this._jitterFrames = jitter;
      this._queuedGeneration = generation;
    }
    this._push(pcm);
    // Latency cap: past the jitter target plus MAX_EXTRA_FRAMES, trim back to
    // the target plus one frame of headroom. Trimming only down to the cap
    // would leave the extra frames as permanent delay, since output drains at
    // the input rate.
    if (this._outQueue.length > this._jitterFrames + MAX_EXTRA_FRAMES) {
      while (this._outQueue.length > this._jitterFrames + 1) {
        this._queuedSamples -= this._outQueue.shift().length;
      }
    }
  }

  _push(pcm) {
    this._outQueue.push(pcm);
    this._queuedSamples += pcm.length;
  }

  // Accumulate input into 480-sample frames and send to worker.
  _captureInput(inCh) {
    for (let i = 0; i < inCh.length; i++) {
      this._inBuf[this._inIdx++] = inCh[i];
      if (this._inIdx === FRAME_SIZE) {
        const frame = new Float32Array(this._inBuf);
        const target = this._workerPort ?? this.port;
        target.postMessage({ type: 'capture-frame', pcm: frame, seq: this._seq++ }, [frame.buffer]);
        this._inIdx = 0;
      }
    }
  }

  // Drain the output queue into the audio engine block, zero-filling on underrun.
  _drainOutput(outCh) {
    let written = 0;
    while (written < outCh.length) {
      if (!this._outPartial && !this._nextPartial()) {
        outCh.fill(0, written);
        return;
      }
      const take = Math.min(outCh.length - written, this._outPartial.length - this._outPartialIdx);
      for (let i = 0; i < take; i++) outCh[written + i] = this._outPartial[this._outPartialIdx + i];
      this._queuedSamples -= take;
      written += take;
      this._outPartialIdx += take;
      if (this._outPartialIdx === this._outPartial.length) this._outPartial = null;
    }
  }

  // Pull the next queued frame; returns false when the queue is empty.
  _nextPartial() {
    if (this._outQueue.length === 0) return false;
    this._outPartial = this._outQueue.shift();
    this._outPartialIdx = 0;
    return true;
  }
}

registerProcessor('df3-processor', DF3Processor);
