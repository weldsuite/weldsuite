/**
 * The getUserMedia patch: the call client's own microphone requests come back
 * through the suppressor, looking like the microphone they came from, and the
 * raw microphone is what the client gets when the suppressor can't start.
 */

import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { NoiseSuppressor, createNoiseSuppressor, installGetUserMediaPatch } from '../src';

function track(kind: 'audio' | 'video', label = `${kind} device`) {
  return {
    kind,
    label,
    getSettings: () => ({ deviceId: `${kind}-id`, groupId: 'group-1' }),
  } as unknown as MediaStreamTrack;
}

class FakeMediaStream {
  private readonly tracks: MediaStreamTrack[];
  constructor(tracks: MediaStreamTrack[] = []) {
    this.tracks = [...tracks];
  }
  addTrack(t: MediaStreamTrack) {
    this.tracks.push(t);
  }
  getAudioTracks() {
    return this.tracks.filter((t) => t.kind === 'audio');
  }
  getVideoTracks() {
    return this.tracks.filter((t) => t.kind === 'video');
  }
}

const asStream = (tracks: MediaStreamTrack[] = []) => new FakeMediaStream(tracks) as unknown as MediaStream;

let original: Mock<(c?: MediaStreamConstraints) => Promise<MediaStream>>;

beforeEach(() => {
  vi.stubGlobal('MediaStream', FakeMediaStream);
  original = vi.fn(async (c?: MediaStreamConstraints) => {
    const tracks: MediaStreamTrack[] = [];
    if (c?.audio) tracks.push(track('audio', 'Studio mic'));
    if (c?.video) tracks.push(track('video'));
    return asStream(tracks);
  });
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: original } });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function fakeSuppressor(process: (s: MediaStream) => Promise<MediaStream>) {
  const fn = vi.fn(process);
  return { suppressor: { process: fn } as unknown as NoiseSuppressor, process: fn };
}

describe('installGetUserMediaPatch', () => {
  it('cleans the audio, keeps the video, and names the real microphone', async () => {
    const processedTrack = {
      kind: 'audio',
      label: 'MediaStreamAudioDestinationNode',
      getSettings: () => ({ deviceId: 'webaudio', sampleRate: 48000 }),
    } as unknown as MediaStreamTrack;
    const { suppressor, process } = fakeSuppressor(async () => asStream([processedTrack]));
    const restore = installGetUserMediaPatch(suppressor);

    const stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: 'mic-2' }, video: true });

    // The browser's own suppression is off: the suppressor does it.
    expect(original).toHaveBeenCalledWith({
      audio: { deviceId: 'mic-2', noiseSuppression: false, echoCancellation: true, autoGainControl: true },
      video: true,
    });
    const [audio] = stream.getAudioTracks();
    expect(audio).toBe(processedTrack);
    expect(audio.label).toBe('Studio mic');
    expect(audio.getSettings()).toMatchObject({ deviceId: 'audio-id', groupId: 'group-1', sampleRate: 48000 });
    expect(stream.getVideoTracks()).toHaveLength(1);

    // Restored: the next request goes straight to the browser again.
    restore();
    const raw = await navigator.mediaDevices.getUserMedia({ audio: true });
    expect(raw.getAudioTracks()[0].label).toBe('Studio mic');
    expect(process).toHaveBeenCalledTimes(1);
  });

  it('leaves video-only requests alone', async () => {
    const { suppressor, process } = fakeSuppressor(async (s) => s);
    installGetUserMediaPatch(suppressor);
    await navigator.mediaDevices.getUserMedia({ video: true });
    expect(original).toHaveBeenCalledWith({ video: true });
    expect(process).not.toHaveBeenCalled();
  });

  it('hands back the raw microphone when the suppressor fails or returns no audio', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const failing = fakeSuppressor(async () => {
      throw new Error('worklet failed to load');
    });
    let restore = installGetUserMediaPatch(failing.suppressor);
    let stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    expect(stream.getAudioTracks()[0].label).toBe('Studio mic');
    restore();

    restore = installGetUserMediaPatch(fakeSuppressor(async () => asStream()).suppressor);
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    expect(stream.getAudioTracks()[0].label).toBe('Studio mic');
    restore();
  });
});

describe('createNoiseSuppressor', () => {
  it('builds a suppressor that starts switched off when asked to', () => {
    const s = createNoiseSuppressor({ workerUrl: 'rnnoise.js', workletUrl: 'worklet.js', initialBypass: true });
    expect(s).toBeInstanceOf(NoiseSuppressor);
    expect(s.bypassed).toBe(true);
  });
});
