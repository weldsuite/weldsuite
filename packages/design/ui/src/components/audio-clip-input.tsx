import { useCallback, useEffect, useId, useRef, useState, type ChangeEvent } from 'react';
import { Loader2, Mic, Play, Square, Trash2, Upload } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { useUiLabels } from '@weldsuite/ui/providers/ui-labels-provider';
import { cn } from '@weldsuite/ui/lib/utils';
import { WavError, normalizeToWav, type NormalizedWav } from '@weldsuite/ui/lib/wav';

export interface AudioClipInputProps {
  /** Whether a clip is stored: it can be played and removed, and a new one replaces it. */
  hasClip: boolean;
  /** Length of the stored clip. */
  durationMs?: number | null;
  /** The longest clip, in milliseconds. A longer recording stops itself; a longer file is refused. */
  maxDurationMs: number;
  /**
   * A new clip, already 16 kHz mono 16-bit WAV: the browser converts what was
   * recorded or picked. The host stores it (and sets `hasClip`); a rejection is
   * the host's to show (`error`).
   */
  onClip: (clip: NormalizedWav) => void | Promise<void>;
  /** The person removed the clip. */
  onRemove: () => void;
  /**
   * A link that plays the stored clip, for a clip this browser did not just
   * make. Without one, only a clip made here can be played.
   */
  getPlaybackUrl?: () => Promise<string>;
  /** The host is storing the clip. */
  saving?: boolean;
  disabled?: boolean;
  /** The host's own failure (a refused upload), shown under the controls. */
  error?: string | null;
  /** The `id` of the record button, so a `<label htmlFor>` can name the control. */
  id?: string;
  /** Ties the controls to a hint or an error elsewhere. */
  'aria-describedby'?: string;
  className?: string;
}

type Phase = 'idle' | 'recording' | 'processing';

/** `m:ss` of a number of milliseconds. */
function clock(ms: number): string {
  const total = Math.floor(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function seconds(ms: number): string {
  return String(Math.round(ms / 100) / 10);
}

/** The loudness (0 to 1) of what an `AnalyserNode` hears right now. */
function level(analyser: AnalyserNode, buffer: Uint8Array<ArrayBuffer>): number {
  analyser.getByteTimeDomainData(buffer);
  let peak = 0;
  for (const sample of buffer) peak = Math.max(peak, Math.abs(sample - 128));
  return Math.min(1, peak / 96);
}

/**
 * Records a short clip with the microphone or takes an audio file, converts it
 * in the browser to the telephone format the server plays (16 kHz mono 16-bit
 * WAV), and plays and removes it. A level meter shows the microphone is heard.
 * The host stores the clip; this component only makes it.
 */
export function AudioClipInput({
  hasClip,
  durationMs,
  maxDurationMs,
  onClip,
  onRemove,
  getPlaybackUrl,
  saving = false,
  disabled = false,
  error,
  id,
  'aria-describedby': describedBy,
  className,
}: Readonly<AudioClipInputProps>) {
  const labels = useUiLabels().audioClipInput;
  const fallbackId = useId();
  const baseId = id ?? fallbackId;

  const [phase, setPhase] = useState<Phase>('idle');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [localUrl, setLocalUrl] = useState<string | null>(null);

  const fileInput = useRef<HTMLInputElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const meter = useRef<HTMLDivElement>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const stopCapture = useRef<(() => void) | null>(null);
  const urlFor = useRef<string | null>(null);

  const busy = phase !== 'idle' || saving;

  const forgetLocalUrl = useCallback(() => {
    if (urlFor.current) URL.revokeObjectURL(urlFor.current);
    urlFor.current = null;
    setLocalUrl(null);
  }, []);

  // A removed clip takes its local copy with it.
  useEffect(() => {
    if (!hasClip) forgetLocalUrl();
  }, [hasClip, forgetLocalUrl]);

  // Leaving the page part-way releases the microphone and the object URL.
  useEffect(
    () => () => {
      stopCapture.current?.();
      if (urlFor.current) URL.revokeObjectURL(urlFor.current);
    },
    [],
  );

  const failure = useCallback(
    (cause: unknown) => {
      if (cause instanceof WavError) {
        switch (cause.code) {
          case 'too_long':
            return labels.errors.tooLong.replace('{seconds}', seconds(maxDurationMs));
          case 'unsupported':
            return labels.errors.unsupported;
          case 'empty':
            return labels.errors.empty;
          default:
            return labels.errors.decodeFailed;
        }
      }
      return labels.errors.decodeFailed;
    },
    [labels, maxDurationMs],
  );

  const accept = useCallback(
    async (source: Blob, options: { trim?: boolean } = {}) => {
      setPhase('processing');
      setProblem(null);
      try {
        // A recording stopped at its limit is cut to it; a file that is too long is refused.
        const clip = await normalizeToWav(source, maxDurationMs, options);
        const url = URL.createObjectURL(clip.wav);
        if (urlFor.current) URL.revokeObjectURL(urlFor.current);
        urlFor.current = url;
        setLocalUrl(url);
        setPhase('idle');
        await onClip(clip);
      } catch (cause) {
        setPhase('idle');
        // A rejection from the host is the host's to show; only conversion failures are ours.
        if (cause instanceof WavError) setProblem(failure(cause));
      }
    },
    [failure, maxDurationMs, onClip],
  );

  const startRecording = async () => {
    setProblem(null);
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setProblem(labels.errors.unsupported);
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (cause) {
      const name = cause instanceof DOMException ? cause.name : '';
      setProblem(
        name === 'NotAllowedError' || name === 'PermissionDeniedError'
          ? labels.errors.microphoneDenied
          : labels.errors.microphoneUnavailable,
      );
      return;
    }

    const chunks: Blob[] = [];
    const mediaRecorder = new MediaRecorder(stream);
    recorder.current = mediaRecorder;

    // The level meter: the microphone's loudness on every frame, written straight to the bar.
    const AudioContextClass = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    const context = AudioContextClass ? new AudioContextClass() : null;
    let frame = 0;
    if (context) {
      const analyser = context.createAnalyser();
      analyser.fftSize = 512;
      context.createMediaStreamSource(stream).connect(analyser);
      const samples = new Uint8Array(new ArrayBuffer(analyser.fftSize));
      const draw = () => {
        if (meter.current) meter.current.style.transform = `scaleX(${level(analyser, samples)})`;
        frame = requestAnimationFrame(draw);
      };
      draw();
    }

    const startedAt = Date.now();
    const tick = setInterval(() => {
      const spent = Date.now() - startedAt;
      setElapsedMs(spent);
      // A clip never runs past its limit: stopping at it is the limit, not an error.
      if (spent >= maxDurationMs && mediaRecorder.state === 'recording') mediaRecorder.stop();
    }, 200);

    const release = () => {
      clearInterval(tick);
      cancelAnimationFrame(frame);
      if (meter.current) meter.current.style.transform = 'scaleX(0)';
      stream.getTracks().forEach((track) => track.stop());
      void context?.close().catch(() => undefined);
      stopCapture.current = null;
      recorder.current = null;
    };
    stopCapture.current = () => {
      mediaRecorder.ondataavailable = null;
      mediaRecorder.onstop = null;
      if (mediaRecorder.state === 'recording') mediaRecorder.stop();
      release();
    };

    mediaRecorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    };
    mediaRecorder.onstop = () => {
      release();
      setElapsedMs(0);
      void accept(new Blob(chunks, { type: mediaRecorder.mimeType }), { trim: true });
    };

    setElapsedMs(0);
    setPhase('recording');
    mediaRecorder.start();
  };

  const stopRecording = () => {
    if (recorder.current?.state === 'recording') recorder.current.stop();
  };

  const pickFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // The same file picked twice still fires `change`.
    event.target.value = '';
    if (file) void accept(file);
  };

  const togglePlayback = async () => {
    const element = audio.current;
    if (!element) return;
    if (playing) {
      element.pause();
      element.currentTime = 0;
      setPlaying(false);
      return;
    }
    setProblem(null);
    try {
      const source = localUrl ?? (await getPlaybackUrl?.());
      if (!source) return;
      if (element.src !== source) element.src = source;
      await element.play();
      setPlaying(true);
    } catch {
      setPlaying(false);
      setProblem(labels.errors.playFailed);
    }
  };

  const remove = () => {
    audio.current?.pause();
    setPlaying(false);
    forgetLocalUrl();
    onRemove();
  };

  const canPlay = hasClip && (localUrl !== null || getPlaybackUrl !== undefined);
  const shownProblem = problem ?? error ?? null;
  const length = durationMs ? labels.length.replace('{seconds}', seconds(durationMs)) : null;
  const summary = [hasClip ? length : labels.empty, labels.maxLength.replace('{seconds}', seconds(maxDurationMs))]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className={cn('space-y-2', className)} data-testid="audio-clip-input">
      <div className="flex flex-wrap items-center gap-2">
        {phase === 'recording' ? (
          <Button type="button" variant="destructive" size="sm" onClick={stopRecording} id={baseId} aria-describedby={describedBy}>
            <Square />
            {labels.stopRecording}
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void startRecording()}
            disabled={disabled || busy}
            id={baseId}
            aria-describedby={describedBy}
          >
            <Mic />
            {labels.record}
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => fileInput.current?.click()}
          disabled={disabled || busy}
        >
          <Upload />
          {labels.upload}
        </Button>
        {canPlay && phase === 'idle' && (
          <Button type="button" variant="ghost" size="sm" onClick={() => void togglePlayback()} disabled={disabled || saving}>
            {playing ? <Square /> : <Play />}
            {playing ? labels.stopPlaying : labels.play}
          </Button>
        )}
        {hasClip && phase === 'idle' && (
          <Button type="button" variant="ghost" size="sm" onClick={remove} disabled={disabled || saving}>
            <Trash2 />
            {labels.remove}
          </Button>
        )}
        <input
          ref={fileInput}
          type="file"
          accept="audio/*"
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={pickFile}
          data-testid="audio-clip-file"
        />
        {/* Played by the buttons above, so it draws nothing; the clip is stored elsewhere. */}
        <audio ref={audio} preload="none" onEnded={() => setPlaying(false)} />
      </div>

      {phase === 'recording' && (
        <div className="flex items-center gap-3" data-testid="audio-clip-recording">
          <span className="size-2 shrink-0 animate-pulse rounded-full bg-destructive motion-reduce:animate-none" aria-hidden="true" />
          <span className="text-sm tabular-nums" aria-hidden="true">
            {clock(elapsedMs)} / {clock(maxDurationMs)}
          </span>
          <div className="h-2 w-32 overflow-hidden rounded-full bg-muted" aria-hidden="true">
            <div ref={meter} className="h-full origin-left scale-x-0 bg-primary" data-testid="audio-clip-level" />
          </div>
        </div>
      )}

      <output className="block text-sm text-muted-foreground">
        {phase === 'recording' && labels.recording}
        {phase === 'processing' && (
          <span className="inline-flex items-center gap-1.5">
            <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
            {labels.processing}
          </span>
        )}
        {phase === 'idle' && saving && (
          <span className="inline-flex items-center gap-1.5">
            <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
            {labels.saving}
          </span>
        )}
        {phase === 'idle' && !saving && summary}
      </output>

      {shownProblem && (
        <p className="text-sm text-destructive" role="alert" data-testid="audio-clip-error">
          {shownProblem}
        </p>
      )}
    </div>
  );
}
