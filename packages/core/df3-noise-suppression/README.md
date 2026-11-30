# @weldsuite/df3-noise-suppression

Real-time noise suppression on the microphone for WeldChat calls and WeldMeet
meetings in the browser, at the level of commercial noise cancellers, with
nothing outside the install: no cloud inference, no licence server, no CDN.
Every file is served from the app's own origin and the audio never leaves the
device.

Two engines, both WebAssembly in a Web Worker:

| Engine | What | Per 10 ms frame | Use |
|---|---|---|---|
| **DeepFilterNet3** ([upstream](https://github.com/Rikorose/DeepFilterNet), MIT/Apache-2.0) | Full-band (48 kHz) deep filtering; removes non-stationary noise (typing, clatter, traffic, a busy room) as well as hum and fans | ~2 ms | The engine to use |
| **RNNoise** ([xiph](https://github.com/xiph/rnnoise) via [`@jitsi/rnnoise-wasm`](https://github.com/jitsi/rnnoise-wasm)) | Light recurrent model; good on steady noise | ~0.3 ms | While DeepFilterNet loads, and where it can't run |

On upstream's own 0 dB SNR test clip (`assets/noisy_snr0.wav`), scored against
the clean recording: noisy input 6.1 dB SI-SDR, RNNoise 15.0 dB,
DeepFilterNet3 20.0 dB. This build's output matches upstream's native
`deep-filter` CLI to the 16-bit sample.

## Architecture

```
MediaStream (mic)
  └─> AudioContext (sampleRate: 48000)
      └─> MediaStreamSource
          └─> AudioWorkletNode (df3-processor)
              ├─ buffers 128-sample blocks into 480-sample frames
              ├─ frame → worker over a direct MessageChannel (no main thread)
              ├─ denoised frame ← worker, jitter-buffered, onto the output
              └─ on an engine switch: crossfade, drop the old engine's late frames
          └─> MediaStreamDestination
              └─> processed MediaStreamTrack → the call client

rnnoise-worker     rnnoise_process_frame (480 samples, in place)
deepfilter-worker  df_process (libDF: STFT, ERB features, encoder + ERB and
                   deep-filter decoders on tract, deep filtering, iSTFT)
```

Both engines work on 480-sample frames at 48 kHz (DeepFilterNet's hop size),
so frames map 1:1 with no resampling, and the worklet does not care which
engine is behind its port.

**Engine choice, per microphone** (`NoiseSuppressor`):

1. RNNoise starts at once (its wasm is inlined in the worker).
2. DeepFilterNet loads in the background: `deepfilter.wasm` is fetched and
   compiled once per page (`loadDeepFilterModule`, which apps also call early,
   for instance while a call rings), then each worker builds the model
   (~0.4 s). The microphone moves to it as soon as it is ready; the worklet
   crossfades and gives DeepFilterNet one more frame of headroom (its frames
   now and then take a whole 10 ms).
3. A browser without WebAssembly SIMD, or a device with fewer than four cores,
   never downloads DeepFilterNet (`deepFilterSupported`).
4. A load watchdog in the DeepFilterNet worker reports `overload` when it
   can't keep up (a second averaging over 70% of real time, twice in a row).
   The microphone goes back to RNNoise and tries DeepFilterNet again after
   30 s, 60 s and 120 s, then stays on RNNoise. If DeepFilterNet fails, it is
   dropped for the call.

Latency added: RNNoise ~20 ms, DeepFilterNet ~50 ms (30 ms algorithmic, the
rest buffering).

## Usage

```ts
import { createNoiseSuppressor, installGetUserMediaPatch } from '@weldsuite/df3-noise-suppression';
import rnnoiseWorkerUrl from '@weldsuite/df3-noise-suppression/rnnoise-worker?worker&url';
import deepFilterWorkerUrl from '@weldsuite/df3-noise-suppression/deepfilter-worker?worker&url';
import deepFilterWasmUrl from '@weldsuite/df3-noise-suppression/deepfilter.wasm?url';

const suppressor = createNoiseSuppressor({
  workerUrl: rnnoiseWorkerUrl,
  workletUrl: '/df3-worklet-processor.js', // copied to public/ on install
  deepFilter: { workerUrl: deepFilterWorkerUrl, wasmUrl: deepFilterWasmUrl },
  logRtf: import.meta.env.DEV,
});

// The call client's own mic acquisition (RealtimeKit, LiveKit) goes through
// the suppressor. Returns a restore(); call it before dispose().
const restore = installGetUserMediaPatch(suppressor);

// The user's switch: off passes the microphone through untouched.
suppressor.setBypass(true);

// on call end:
restore();
await suppressor.dispose();
```

In the platform, `apps/web/platform/lib/noise-suppression.ts` does this for
both call contexts.

For manual stream wiring, `suppressor.process(rawStream)` returns the processed
`MediaStream`. Each `process()` call builds its own pipeline, which is freed
(raw mic included) when its processed track is stopped; `dispose()` frees the
rest. Never tear one pipeline down from another: RTK acquires the mic several
times per join and keeps whichever track it settled on. When the raw mic track
ends (microphone access revoked, device unplugged) the processed track is ended
too and fires `ended`, so the client re-acquires the mic as it does for a raw
track.

## Serving

- The workers and `deepfilter.wasm` must come from the app's own origin. With
  Vite, `?worker&url` and `?url` emit them as hashed assets.
- The worklet is copied to the app's `public/` by `df3-install-worklet`
  (postinstall).
- `deepfilter.wasm` is ~20 MB (12 MB code, 8 MB model weights): ~9.6 MB over
  the wire with brotli, once, then from the HTTP cache. Send it as
  `application/wasm` for a streaming compile; with another type it is
  compiled from its bytes instead.
- No COOP/COEP needed (no SharedArrayBuffer), and the module needs no imports.

## Tests

```bash
pnpm --filter @weldsuite/df3-noise-suppression test
```

Vitest in Node: the engine switching and fallback (`test/engines.test.ts`,
with fake Web Audio and workers), the worklet, the `getUserMedia` patch, and
both workers, the DeepFilterNet one against the real `wasm/deepfilter.wasm`.

## Rebuilding `deepfilter.wasm`

`wasm/deepfilter.wasm` is committed, so apps build without a Rust toolchain.
`deepfilter/` is the crate it comes from: upstream libDF at a pinned commit,
the DeepFilterNet3 model embedded, a C ABI (no wasm-bindgen), built for
`wasm32-unknown-unknown` with SIMD. After changing it, its `Cargo.lock` or the
upstream revision:

```bash
pnpm --filter @weldsuite/df3-noise-suppression build:deepfilter
```

It needs rustup; the crate's `rust-toolchain.toml` brings the compiler and the
wasm32 target. Two pins matter: tract stays at 0.21.4 (what upstream builds
with; later 0.21 releases renamed APIs libDF uses), and `ahash` at 0.8.11
(later releases pull a getrandom backend that needs wasm-bindgen glue).

The denoiser runs with the local-SNR thresholds of upstream's CLI
(-15 / 35 / 35 dB). libDF's library defaults (-10 / 30 / 20) silence quiet
speech at low SNR and scored 6.7 dB SI-SDR on the clip above.

## Known limitations

- Web clients only. The mobile apps rely on the OS's voice processing.
- Background voices are speech to both models, so other people talking nearby
  are not removed.
- AudioContext fixed at 48 kHz; if a browser ignores the hint we only warn
  (a resampler is a TODO).
