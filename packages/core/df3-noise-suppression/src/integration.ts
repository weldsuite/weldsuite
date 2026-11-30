import { NoiseSuppressor } from './NoiseSuppressor';
import type { DeepFilterOptions, NoiseEngine } from './types';

export interface CreateNoiseSuppressorOptions {
  /** The RNNoise worker (`@weldsuite/df3-noise-suppression/rnnoise-worker`). */
  workerUrl: string;
  workletUrl: string;
  /** DeepFilterNet3. Left out, only RNNoise runs. */
  deepFilter?: DeepFilterOptions;
  logRtf?: boolean;
  /** Start with suppression switched off (the user turned it off). */
  initialBypass?: boolean;
  onEngineChange?: (engine: NoiseEngine) => void;
}

/**
 * Builds the noise-suppression pipeline (worklet + workers). With
 * `deepFilter`, the microphone is cleaned by DeepFilterNet3 as soon as its
 * module is loaded, and by RNNoise until then (and wherever DeepFilterNet
 * can't run). Every file comes from the app's own origin.
 */
export function createNoiseSuppressor(options: CreateNoiseSuppressorOptions): NoiseSuppressor {
  return new NoiseSuppressor({
    workerUrl: options.workerUrl,
    workletUrl: options.workletUrl,
    deepFilter: options.deepFilter,
    logRtf: options.logRtf,
    initialBypass: options.initialBypass,
    onEngineChange: options.onEngineChange,
  });
}

/**
 * Wraps navigator.mediaDevices.getUserMedia. When audio is requested,
 * routes the raw stream through the suppressor and returns the processed
 * stream (with the original video track if one was requested). Audio-disabled
 * requests are passed through untouched.
 *
 * Returns a restore() that puts the original back. Call restore() on
 * call cleanup BEFORE disposing the suppressor.
 *
 * Each intercepted call gets its own pipeline, freed when the returned audio
 * track is stopped (see NoiseSuppressor). The processed track reports the raw
 * mic's deviceId, groupId and label: RTK checks the track's deviceId against
 * its device list, and an unknown one (the WebAudio destination's) made it
 * stop the track and re-acquire the mic on every join.
 */
export function installGetUserMediaPatch(suppressor: NoiseSuppressor): () => void {
  const mediaDevices = navigator.mediaDevices;
  const original = mediaDevices.getUserMedia.bind(mediaDevices);

  const patched = async (constraints?: MediaStreamConstraints): Promise<MediaStream> => {
    const wantsAudio = !!constraints?.audio;
    if (!wantsAudio) return original(constraints);

    const audioConstraints =
      typeof constraints!.audio === 'object' && constraints!.audio !== null
        ? { ...constraints!.audio }
        : ({} as MediaTrackConstraints);
    audioConstraints.noiseSuppression = false;
    audioConstraints.echoCancellation = audioConstraints.echoCancellation ?? true;
    audioConstraints.autoGainControl = audioConstraints.autoGainControl ?? true;

    const raw = await original({
      audio: audioConstraints,
      video: constraints!.video,
    });

    // Defensive: if init fails (worklet load error, wasm crash, …) we MUST NOT
    // break the mic. Fall back to the raw stream and log a single warning so
    // the user can diagnose, but the call still works without noise suppression.
    let processed: MediaStream;
    try {
      processed = await suppressor.process(new MediaStream(raw.getAudioTracks()));
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn('[noise] suppressor failed to init, falling back to raw mic:', err);
      return raw;
    }
    const processedAudio = processed.getAudioTracks()[0];
    if (!processedAudio) {
      // eslint-disable-next-line no-console
      console.warn('[noise] suppressor returned no audio track, falling back to raw mic');
      return raw;
    }

    const rawAudio = raw.getAudioTracks()[0];
    if (rawAudio) mirrorDeviceIdentity(processedAudio, rawAudio);

    const out = new MediaStream();
    out.addTrack(processedAudio);
    for (const track of raw.getVideoTracks()) out.addTrack(track);
    return out;
  };

  Object.defineProperty(mediaDevices, 'getUserMedia', {
    configurable: true,
    writable: true,
    value: patched,
  });

  return () => {
    Object.defineProperty(mediaDevices, 'getUserMedia', {
      configurable: true,
      writable: true,
      value: original,
    });
  };
}

/**
 * Makes the processed track describe itself as the microphone it came from,
 * so device lookups (RTK's preferred-device check, the active-device marker in
 * the mic menu) see the real input instead of a synthetic WebAudio device.
 */
function mirrorDeviceIdentity(processed: MediaStreamTrack, raw: MediaStreamTrack): void {
  const { deviceId, groupId } = raw.getSettings();
  const getProcessedSettings = processed.getSettings.bind(processed);
  processed.getSettings = () => ({ ...getProcessedSettings(), deviceId, groupId });
  Object.defineProperty(processed, 'label', { configurable: true, value: raw.label });
}
