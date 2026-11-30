#!/usr/bin/env node
/**
 * Rebuilds `wasm/deepfilter.wasm` from `deepfilter/` (upstream libDF with the
 * DeepFilterNet3 model embedded, for wasm32-unknown-unknown with SIMD).
 *
 * The .wasm is committed, so the apps build without a Rust toolchain. Run
 * this after changing the crate, its Cargo.lock or the upstream revision:
 *
 *   pnpm --filter @weldsuite/df3-noise-suppression build:deepfilter
 *
 * Needs rustup (the crate's rust-toolchain.toml installs the compiler and the
 * wasm32 target). CARGO_TARGET_DIR is honoured.
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const crate = join(root, 'deepfilter');
const targetDir = process.env.CARGO_TARGET_DIR ? resolve(process.env.CARGO_TARGET_DIR) : join(crate, 'target');

const build = spawnSync('cargo', ['build', '--release', '--locked'], {
  cwd: crate,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
if (build.status !== 0) process.exit(build.status ?? 1);

const built = join(targetDir, 'wasm32-unknown-unknown', 'release', 'weldsuite_deepfilter_wasm.wasm');
const out = join(root, 'wasm', 'deepfilter.wasm');
mkdirSync(dirname(out), { recursive: true });
copyFileSync(built, out);
console.log(`[deepfilter] ${out} (${(statSync(out).size / 1e6).toFixed(2)} MB)`);
