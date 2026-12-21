/**
 * Turns any audio the browser can decode into the one format a phone line
 * plays: WAV, PCM signed 16-bit little-endian, mono, 16 kHz. The encoder is
 * pure (a header and the samples); `normalizeToWav` does the browser's part
 * (decode, mix down and resample with an `OfflineAudioContext`).
 */

/** What the server's audio route takes (`POST /api/desk/phone/audio`). */
export const WAV_SAMPLE_RATE = 16_000
const BYTES_PER_SAMPLE = 2
const HEADER_BYTES = 44

/** Why a clip could not be turned into a WAV. */
export type WavErrorCode = "unsupported" | "decode_failed" | "too_long" | "empty"

export class WavError extends Error {
  constructor(
    readonly code: WavErrorCode,
    message?: string,
  ) {
    super(message ?? code)
    this.name = "WavError"
  }
}

/** Size in bytes of a mono 16 kHz 16-bit WAV that holds `seconds` of audio. */
export function wavBytesFor(seconds: number): number {
  return HEADER_BYTES + Math.ceil(seconds * WAV_SAMPLE_RATE) * BYTES_PER_SAMPLE
}

/** One float sample in [-1, 1] as a signed 16-bit integer: clamped, then rounded to the nearest. */
export function floatToInt16(sample: number): number {
  if (Number.isNaN(sample)) return 0
  const clamped = Math.max(-1, Math.min(1, sample))
  return clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff)
}

/** The average of several channels, sample by sample (a mono clip comes back as it is). */
export function mixToMono(channels: readonly Float32Array[]): Float32Array {
  const first = channels[0]
  if (!first) return new Float32Array(0)
  if (channels.length === 1) return first
  const mono = new Float32Array(first.length)
  for (const channel of channels) {
    for (let i = 0; i < mono.length; i++) mono[i] = (mono[i] ?? 0) + (channel[i] ?? 0)
  }
  for (let i = 0; i < mono.length; i++) mono[i] = (mono[i] ?? 0) / channels.length
  return mono
}

/** A WAV file (RIFF, `fmt ` PCM, `data`) of mono 16-bit samples at `sampleRate`. */
export function encodeWav(samples: Float32Array, sampleRate: number = WAV_SAMPLE_RATE): ArrayBuffer {
  const dataBytes = samples.length * BYTES_PER_SAMPLE
  const buffer = new ArrayBuffer(HEADER_BYTES + dataBytes)
  const view = new DataView(buffer)
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.codePointAt(i) ?? 0)
  }

  ascii(0, "RIFF")
  view.setUint32(4, 36 + dataBytes, true)
  ascii(8, "WAVE")
  ascii(12, "fmt ")
  view.setUint32(16, 16, true) // fmt chunk size
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * BYTES_PER_SAMPLE, true) // byte rate
  view.setUint16(32, BYTES_PER_SAMPLE, true) // block align
  view.setUint16(34, 16, true) // bits per sample
  ascii(36, "data")
  view.setUint32(40, dataBytes, true)
  for (let i = 0; i < samples.length; i++) {
    view.setInt16(HEADER_BYTES + i * BYTES_PER_SAMPLE, floatToInt16(samples[i] ?? 0), true)
  }
  return buffer
}

/** A blob's bytes. `Blob.arrayBuffer` is everywhere the app runs; the reader covers older engines. */
// Browsers take arrayBuffer(); the FileReader path is for test environments
// (jsdom) whose Blob has no arrayBuffer().
function readBlob(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === "function") return blob.arrayBuffer()
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as ArrayBuffer)
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the file"))
    reader.readAsArrayBuffer(blob)
  })
}

export interface NormalizedWav {
  wav: Blob
  durationMs: number
}

interface AudioContextWindow {
  AudioContext?: typeof AudioContext
  webkitAudioContext?: typeof AudioContext
  OfflineAudioContext?: typeof OfflineAudioContext
  webkitOfflineAudioContext?: typeof OfflineAudioContext
}

/**
 * Decodes `source` (any format `decodeAudioData` takes: mp3, m4a, ogg, wav,
 * the WebM a `MediaRecorder` makes), mixes it down to mono and resamples it
 * to 16 kHz in an `OfflineAudioContext`, and encodes the result as a WAV.
 * Rejects with a `WavError`: `unsupported` (no Web Audio), `decode_failed`,
 * `empty` (no samples) or `too_long` (past `maxDurationMs`, checked on the
 * decoded length before anything is resampled).
 *
 * With `trim`, a source past `maxDurationMs` is cut to it instead: a recording
 * stopped at its limit runs a fraction of a second over (the recorder flushes
 * after `stop()`), and reaching the limit is not an error.
 */
export async function normalizeToWav(
  source: Blob | ArrayBuffer,
  maxDurationMs: number,
  options: { trim?: boolean } = {},
): Promise<NormalizedWav> {
  const w = window as unknown as AudioContextWindow
  const Context = w.AudioContext ?? w.webkitAudioContext
  const Offline = w.OfflineAudioContext ?? w.webkitOfflineAudioContext
  if (!Context || !Offline) throw new WavError("unsupported")

  const bytes = source instanceof ArrayBuffer ? source : await readBlob(source)
  const context = new Context()
  let decoded: AudioBuffer
  try {
    decoded = await context.decodeAudioData(bytes)
  } catch {
    throw new WavError("decode_failed")
  } finally {
    void context.close().catch(() => undefined)
  }

  if (decoded.length === 0 || decoded.duration === 0) throw new WavError("empty")
  const tooLong = decoded.duration * 1000 > maxDurationMs
  if (tooLong && !options.trim) throw new WavError("too_long")

  const seconds = tooLong ? maxDurationMs / 1000 : decoded.duration
  // Rendering stops at the context's length, which is what cuts a trimmed clip.
  const frames = Math.max(1, tooLong ? Math.floor(seconds * WAV_SAMPLE_RATE) : Math.ceil(seconds * WAV_SAMPLE_RATE))
  const offline = new Offline(1, frames, WAV_SAMPLE_RATE)
  const node = offline.createBufferSource()
  node.buffer = decoded
  node.connect(offline.destination)
  node.start()
  const rendered = await offline.startRendering()

  const channels: Float32Array[] = []
  for (let channel = 0; channel < rendered.numberOfChannels; channel++) channels.push(rendered.getChannelData(channel))
  const samples = mixToMono(channels)
  return {
    wav: new Blob([encodeWav(samples)], { type: "audio/wav" }),
    durationMs: Math.round((samples.length / WAV_SAMPLE_RATE) * 1000),
  }
}
