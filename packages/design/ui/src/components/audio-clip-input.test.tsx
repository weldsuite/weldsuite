import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const normalize = vi.hoisted(() => vi.fn());
vi.mock('@weldsuite/ui/lib/wav', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@weldsuite/ui/lib/wav')>()),
  normalizeToWav: normalize,
}));

import { WavError } from '@weldsuite/ui/lib/wav';
import { AudioClipInput, type AudioClipInputProps } from './audio-clip-input';

class FakeRecorder {
  static last: FakeRecorder | null = null;
  state: 'inactive' | 'recording' = 'inactive';
  mimeType = 'audio/webm';
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor(readonly stream: MediaStream) {
    FakeRecorder.last = this;
  }
  start() {
    this.state = 'recording';
  }
  stop() {
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['audio'], { type: this.mimeType }) });
    this.onstop?.();
  }
}

const stopTrack = vi.fn();
const getUserMedia = vi.fn();

beforeEach(() => {
  FakeRecorder.last = null;
  stopTrack.mockReset();
  getUserMedia.mockReset().mockResolvedValue({ getTracks: () => [{ stop: stopTrack }] });
  normalize.mockReset().mockResolvedValue({ wav: new Blob(['wav'], { type: 'audio/wav' }), durationMs: 4200 });
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  // No AudioContext: the level meter is skipped, the recording still works.
  vi.stubGlobal('AudioContext', undefined);
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
  URL.createObjectURL = vi.fn(() => 'blob:local-clip');
  URL.revokeObjectURL = vi.fn();
  HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined);
  HTMLMediaElement.prototype.pause = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function setup(props: Partial<AudioClipInputProps> = {}) {
  const onClip = vi.fn();
  const onRemove = vi.fn();
  const view = render(
    <AudioClipInput hasClip={false} maxDurationMs={60_000} onClip={onClip} onRemove={onRemove} {...props} />,
  );
  return { onClip, onRemove, ...view };
}

const pickFile = async (file: File) => {
  await act(async () => {
    fireEvent.change(screen.getByTestId('audio-clip-file'), { target: { files: [file] } });
  });
};

describe('AudioClipInput', () => {
  it('offers recording and upload, and says there is no clip yet and how long one may be', () => {
    setup();
    expect((screen.getByRole('button', { name: 'Record' }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole('button', { name: 'Upload file' }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByRole('button', { name: 'Play' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('No recording yet · Up to 60 s');
  });

  it('converts a picked file and hands the WAV to the host', async () => {
    const { onClip } = setup();
    await pickFile(new File(['x'], 'greeting.mp3', { type: 'audio/mpeg' }));

    expect(normalize).toHaveBeenCalledWith(expect.any(File), 60_000, {});
    expect(onClip).toHaveBeenCalledWith({ wav: expect.any(Blob), durationMs: 4200 });
  });

  it('shows why a file was refused and never offers it to the host', async () => {
    normalize.mockRejectedValue(new WavError('too_long'));
    const { onClip } = setup({ maxDurationMs: 60_000 });
    await pickFile(new File(['x'], 'long.mp3'));

    expect(screen.getByTestId('audio-clip-error').textContent).toContain('The clip is longer than 60 s.');
    expect(onClip).not.toHaveBeenCalled();
  });

  it('records from the microphone, stops on request and hands over the converted clip', async () => {
    const { onClip } = setup();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Record' }));
    });

    expect(getUserMedia).toHaveBeenCalled();
    expect(screen.getByTestId('audio-clip-recording')).not.toBeNull();
    expect(screen.getByRole('status').textContent).toContain('Recording');
    // While recording, nothing else can start.
    expect((screen.getByRole('button', { name: 'Upload file' }) as HTMLButtonElement).disabled).toBe(true);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }));
    });

    expect(stopTrack).toHaveBeenCalled();
    // A recording is cut to its limit rather than refused.
    expect(normalize).toHaveBeenCalledWith(expect.any(Blob), 60_000, { trim: true });
    expect(onClip).toHaveBeenCalledWith(expect.objectContaining({ durationMs: 4200 }));
    expect(screen.getByRole('button', { name: 'Record' })).not.toBeNull();
  });

  it('stops by itself at the longest length', async () => {
    vi.useFakeTimers();
    const { onClip } = setup({ maxDurationMs: 1000 });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Record' }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1200);
    });
    vi.useRealTimers();

    expect(FakeRecorder.last?.state).toBe('inactive');
    expect(onClip).toHaveBeenCalled();
  });

  it('says when the microphone is blocked', async () => {
    getUserMedia.mockRejectedValue(new DOMException('no', 'NotAllowedError'));
    setup();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Record' }));
    });
    expect(screen.getByTestId('audio-clip-error').textContent).toContain('Microphone access is denied');
    expect(screen.getByRole('button', { name: 'Record' })).not.toBeNull();
  });

  it('plays a clip made here from the local copy, with no link needed', async () => {
    const getPlaybackUrl = vi.fn();
    const { rerender } = setup({ getPlaybackUrl });
    await pickFile(new File(['x'], 'greeting.mp3'));
    rerender(
      <AudioClipInput hasClip durationMs={4200} maxDurationMs={60_000} onClip={vi.fn()} onRemove={vi.fn()} getPlaybackUrl={getPlaybackUrl} />,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    });
    expect(getPlaybackUrl).not.toHaveBeenCalled();
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Stop playing' })).not.toBeNull();
    expect(screen.getByRole('status').textContent).toContain('Length: 4.2 s');
  });

  it('plays a stored clip through the link the host mints', async () => {
    const getPlaybackUrl = vi.fn().mockResolvedValue('https://files.example/clip.wav');
    setup({ hasClip: true, durationMs: 12_000, getPlaybackUrl });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    });
    expect(getPlaybackUrl).toHaveBeenCalledTimes(1);
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalled();
  });

  it('says when a stored clip cannot be played', async () => {
    setup({ hasClip: true, getPlaybackUrl: vi.fn().mockRejectedValue(new Error('gone')) });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    });
    expect(screen.getByTestId('audio-clip-error').textContent).toContain('The clip could not be played.');
  });

  it('removes the clip', () => {
    const { onRemove } = setup({ hasClip: true, getPlaybackUrl: vi.fn() });
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('shows the host\'s own error and a saving state, and locks the controls while saving', () => {
    setup({ saving: true, error: 'The server refused the clip.' });
    expect(screen.getByRole('status').textContent).toContain('Saving...');
    expect(screen.getByTestId('audio-clip-error').textContent).toContain('The server refused the clip.');
    expect((screen.getByRole('button', { name: 'Record' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('is disabled as a whole', () => {
    setup({ disabled: true, hasClip: true, getPlaybackUrl: vi.fn() });
    for (const name of ['Record', 'Upload file', 'Play', 'Remove']) {
      expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true);
    }
  });
});
