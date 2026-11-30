# Noise Suppression, Third-Party Notices

This package bundles the following:

- **DeepFilterNet** (libDF and the DeepFilterNet3 model), Hendrik Schröter.
  Source: https://github.com/Rikorose/DeepFilterNet. **MIT OR Apache-2.0.**
  Compiled to WebAssembly from `deepfilter/` (pinned to an upstream commit)
  into `wasm/deepfilter.wasm`, with the model embedded.
- **tract**, Sonos, Inc. Source: https://github.com/sonos/tract.
  **MIT OR Apache-2.0.** The inference engine inside `deepfilter.wasm`. The
  other Rust crates compiled into it are listed, with their versions, in
  `deepfilter/Cargo.lock`; all are under permissive licenses (MIT and/or
  Apache-2.0 for nearly all, Zlib for zlib-rs).
- **RNNoise**, Jean-Marc Valin / Xiph.Org Foundation / Mozilla. Source:
  https://github.com/xiph/rnnoise. **BSD-3-Clause.** The recurrent-neural-network
  noise-suppression model and C code, compiled to WebAssembly.
- **@jitsi/rnnoise-wasm** 0.2.x, 8x8, Inc. / Jitsi. Source:
  https://github.com/jitsi/rnnoise-wasm. **Apache-2.0.** The WebAssembly build of
  RNNoise; the wasm is inlined (base64) into the generated `rnnoise-worker.js`,
  so there is no separate `.wasm` file to serve.

The `df3-worklet-processor.js` AudioWorklet and the two workers are
first-party WeldSuite code.

See the root `THIRD_PARTY_NOTICES.md` for the canonical list.
