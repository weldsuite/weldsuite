/**
 * Noise cancellation on the microphone in WeldChat calls and WeldMeet
 * meetings: DeepFilterNet3, with RNNoise while it loads and wherever it can't
 * run (`@weldsuite/df3-noise-suppression`). Everything runs in the browser,
 * and every file (workers, worklet, the DeepFilterNet module with its model)
 * is served from the platform's own origin: no audio and no request leaves
 * for a third party.
 */
import {
  createNoiseSuppressor,
  deepFilterSupported,
  loadDeepFilterModule,
  type NoiseSuppressor,
} from '@weldsuite/df3-noise-suppression';
import rnnoiseWorkerUrl from '@weldsuite/df3-noise-suppression/rnnoise-worker?worker&url';
import deepFilterWorkerUrl from '@weldsuite/df3-noise-suppression/deepfilter-worker?worker&url';
import deepFilterWasmUrl from '@weldsuite/df3-noise-suppression/deepfilter.wasm?url';
import { publicEnv } from '@/lib/runtime-config';

/**
 * Noise suppression in calls. Default on; `VITE_NOISE_SUPPRESSION=false`
 * (legacy alias `VITE_DF3_NOISE_SUPPRESSION=false`) leaves the microphone to
 * the browser's own suppression.
 */
export const NOISE_SUPPRESSION_ENABLED =
  publicEnv('VITE_NOISE_SUPPRESSION') !== 'false' &&
  publicEnv('VITE_DF3_NOISE_SUPPRESSION') !== 'false';

/** DeepFilterNet3. Default on; `VITE_NOISE_DEEPFILTER=false` keeps calls on RNNoise. */
const DEEPFILTER_ENABLED = publicEnv('VITE_NOISE_DEEPFILTER') !== 'false';

/** Copied into public/ on install: `audioWorklet.addModule` needs a same-origin URL. */
export const NOISE_WORKLET_URL = '/df3-worklet-processor.js';

/** The small files every call needs, worth fetching on idle: the workers and the worklet. */
export const NOISE_SUPPRESSION_ASSET_URLS: readonly string[] = [
  rnnoiseWorkerUrl,
  ...(DEEPFILTER_ENABLED ? [deepFilterWorkerUrl] : []),
  NOISE_WORKLET_URL,
];

const PREFERENCE_KEY = 'weldsuite-noise-cancellation';

/** The user's choice from the microphone menu, kept for the next call: on unless turned off. */
export function readNoiseCancellationPreference(): boolean {
  try {
    return localStorage.getItem(PREFERENCE_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function storeNoiseCancellationPreference(enabled: boolean): void {
  try {
    localStorage.setItem(PREFERENCE_KEY, enabled ? 'on' : 'off');
  } catch {
    /* storage unavailable: the choice holds for this call only */
  }
}

/** The suppressor for one call, switched off from the start if the user turned it off. */
export function createCallNoiseSuppressor(): NoiseSuppressor {
  return createNoiseSuppressor({
    workerUrl: rnnoiseWorkerUrl,
    workletUrl: NOISE_WORKLET_URL,
    deepFilter: DEEPFILTER_ENABLED ? { workerUrl: deepFilterWorkerUrl, wasmUrl: deepFilterWasmUrl } : undefined,
    // `import.meta.env.PROD` is Vite's build-time boolean, not a turbo-tracked
    // process.env var — eslint-plugin-turbo doesn't distinguish the two.
    logRtf: !import.meta.env.PROD,
    initialBypass: !readNoiseCancellationPreference(),
  });
}

/**
 * Downloads and compiles DeepFilterNet (about 10 MB over the wire, once;
 * cached after that) ahead of a call that is about to start: a call ringing,
 * the pre-join screen. Not on idle: most page loads never make a call.
 */
export function preloadDeepFilter(): void {
  if (!NOISE_SUPPRESSION_ENABLED || !DEEPFILTER_ENABLED) return;
  if (!readNoiseCancellationPreference() || !deepFilterSupported()) return;
  loadDeepFilterModule(deepFilterWasmUrl).catch(() => undefined);
}
