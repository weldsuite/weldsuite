/**
 * WeldChat Clip Player
 *
 * Inline playback component for audio, video, and screen clips
 * rendered inside the message stream.
 */

import { useState, useRef, useCallback, useEffect, useMemo, type RefObject } from 'react';
import { Play, Pause, Volume2, VolumeX, MoreVertical, Download, Share2, Link2, Maximize, X, Captions, Loader2, ChevronRight } from 'lucide-react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { useTranscribeClip } from '@/hooks/queries/use-weldchat-queries';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n/provider';
import { isFeatureAvailable } from '@/lib/edition';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@weldsuite/ui/components/dropdown-menu';
import { Button } from '@weldsuite/ui/components/button';
import type { ChatClipAttachment, ChatClipTranscript } from '@weldsuite/db/schema';

// ============================================================================
// Types
// ============================================================================

interface ClipPlayerProps {
  attachment: ChatClipAttachment;
  channelId?: string;
  messageId?: string;
}

// ============================================================================
// Helpers
// ============================================================================

function formatTime(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

const PLAYBACK_RATES = [1, 1.5, 2];

const WAVEFORM_BAR_COUNT = 48;
const WAVEFORM_MAX_H = 28;

/** Wrap a number to a signed 32-bit integer (same result as `n | 0`). */
const toInt32 = (n: number): number => Math.imul(n, 1);

const SEEK_STEP_SECONDS = 5;

/** Keyboard support for click-to-seek bars: arrow keys move the playhead by a few seconds. */
function seekWithKeyboard(
  e: React.KeyboardEvent,
  media: HTMLMediaElement | null,
  duration: number,
): void {
  if (!media || !duration) return;
  let delta = 0;
  if (e.key === 'ArrowRight') delta = SEEK_STEP_SECONDS;
  else if (e.key === 'ArrowLeft') delta = -SEEK_STEP_SECONDS;
  if (delta === 0) return;
  e.preventDefault();
  e.stopPropagation();
  media.currentTime = Math.max(0, Math.min(duration, media.currentTime + delta));
}

/**
 * Native range input laid over a purely visual progress bar, so seeking gets
 * pointer, touch and keyboard support (and slider semantics) from the browser.
 */
function SeekSlider({
  mediaRef,
  currentTime,
  duration,
  label,
  className,
}: Readonly<{
  mediaRef: RefObject<HTMLMediaElement | null>;
  currentTime: number;
  duration: number;
  label: string;
  className?: string;
}>) {
  return (
    <input
      type="range"
      min={0}
      max={duration || 0}
      step="any"
      value={Math.min(currentTime, duration || 0)}
      disabled={!duration}
      aria-label={label}
      aria-valuetext={`${formatTime(currentTime)} / ${formatTime(duration)}`}
      onChange={(e) => {
        if (mediaRef.current) mediaRef.current.currentTime = Number(e.target.value);
      }}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => seekWithKeyboard(e, mediaRef.current, duration)}
      className={cn(
        'absolute inset-x-0 m-0 w-full cursor-pointer appearance-none bg-transparent opacity-0',
        '[&::-webkit-slider-thumb]:size-0 [&::-webkit-slider-thumb]:appearance-none [&::-moz-range-thumb]:size-0 [&::-moz-range-thumb]:border-0',
        className,
      )}
    />
  );
}

/** Generate a deterministic waveform pattern from the attachment id */
function generateWaveform(seed: string, count: number): number[] {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = toInt32((hash << 5) - hash + seed.codePointAt(i)!);
  }
  const bars: number[] = [];
  for (let i = 0; i < count; i++) {
    hash = toInt32((hash << 5) - hash + i * 7);
    const val = ((hash >>> 0) % 100) / 100;
    bars.push(0.12 + val * 0.88);
  }
  return bars;
}

// ============================================================================
// Audio Clip Player
// ============================================================================

/** Mirrors a media element's play state, position and duration into React state. */
function useMediaPlayback(mediaRef: RefObject<HTMLMediaElement | null>, initialDuration: number) {
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(initialDuration);

  useEffect(() => {
    const media = mediaRef.current;
    if (!media) return;

    const onTimeUpdate = () => setCurrentTime(media.currentTime);
    const onDurationChange = () => {
      if (media.duration && Number.isFinite(media.duration)) setDuration(media.duration);
    };
    const onEnded = () => setIsPlaying(false);
    const onPlay = () => setIsPlaying(true);
    const onPause = () => setIsPlaying(false);

    media.addEventListener('timeupdate', onTimeUpdate);
    media.addEventListener('durationchange', onDurationChange);
    media.addEventListener('ended', onEnded);
    media.addEventListener('play', onPlay);
    media.addEventListener('pause', onPause);

    return () => {
      media.removeEventListener('timeupdate', onTimeUpdate);
      media.removeEventListener('durationchange', onDurationChange);
      media.removeEventListener('ended', onEnded);
      media.removeEventListener('play', onPlay);
      media.removeEventListener('pause', onPause);
    };
  }, [mediaRef]);

  return { isPlaying, currentTime, duration };
}

// ============================================================================
// Transcripts
// ============================================================================

function isTranscriptRunning(transcript: ChatClipTranscript | undefined): boolean {
  return transcript?.status === 'pending' || transcript?.status === 'processing';
}

/**
 * Whether this clip can be sent for a transcript, and the call that does it.
 * Only where the install transcribes clips (`chat-clip-transcription`, an AI
 * provider), for a clip in a message, and only when it has no transcript yet
 * or its last attempt failed.
 */
function useClipTranscription({ attachment, channelId, messageId }: Readonly<ClipPlayerProps>) {
  const { mutate, isPending } = useTranscribeClip();
  const transcript = attachment.transcript;
  const running = isPending || isTranscriptRunning(transcript);
  const offered = isFeatureAvailable('chat-clip-transcription') && !!channelId && !!messageId && !!attachment.id;
  const canRequest = offered && !running && (!transcript || transcript.status === 'failed');
  const request = useCallback(() => {
    if (canRequest && channelId && messageId) {
      mutate({ channelId, messageId, attachmentId: attachment.id });
    }
  }, [canRequest, channelId, messageId, attachment.id, mutate]);
  return { offered, running, canRequest, failed: transcript?.status === 'failed', request };
}

/**
 * The clip's transcript under the player: folded away in a disclosure until
 * opened, or a short note when transcribing failed.
 */
function ClipTranscriptText({ transcript }: Readonly<{ transcript?: ChatClipTranscript }>) {
  const { t } = useI18n();
  if (transcript?.status === 'failed') {
    return <p className="mt-1 px-1 text-xs text-muted-foreground">{t.weldchat.clipPlayer.transcriptFailed}</p>;
  }
  const text = transcript?.status === 'completed' ? transcript.fullText?.trim() : undefined;
  if (!text) return null;
  return (
    <details className="group/transcript mt-1 px-1">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden className="h-3 w-3 transition-transform group-open/transcript:rotate-90" />
        {t.weldchat.clipPlayer.transcript}
      </summary>
      <p className="mt-1 whitespace-pre-wrap break-words text-sm text-foreground">{text}</p>
    </details>
  );
}

function AudioClipPlayer({ attachment, channelId, messageId }: Readonly<ClipPlayerProps>) {
  const { t } = useI18n();
  const copyLink = useCallback(() => {
    navigator.clipboard.writeText(attachment.url).catch(() => {
      toast.error(t.sweep.entities.copyLinkFailed);
    });
  }, [attachment.url, t]);
  const audioRef = useRef<HTMLAudioElement>(null);
  const [rateIndex, setRateIndex] = useState(0);
  const transcription = useClipTranscription({ attachment, channelId, messageId });

  const waveform = useMemo(
    () =>
      generateWaveform(attachment.id || attachment.fileName, WAVEFORM_BAR_COUNT).map((level, position) => ({
        id: `bar-${position}`,
        position,
        level,
      })),
    [attachment.id, attachment.fileName],
  );

  const { isPlaying, currentTime, duration } = useMediaPlayback(audioRef, attachment.durationSeconds || 0);

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (isPlaying) {
      audio.pause();
    } else {
      void audio.play();
    }
  }, [isPlaying]);

  const cycleRate = useCallback(() => {
    const next = (rateIndex + 1) % PLAYBACK_RATES.length;
    setRateIndex(next);
    if (audioRef.current) {
      audioRef.current.playbackRate = PLAYBACK_RATES[next];
    }
  }, [rateIndex]);

  const progress = duration > 0 ? currentTime / duration : 0;

  let transcriptTitle = t.weldchat.clipPlayer.generateTranscript;
  if (transcription.running) transcriptTitle = t.weldchat.clipPlayer.generatingTranscript;
  else if (transcription.failed) transcriptTitle = t.weldchat.clipPlayer.retryTranscript;

  return (
    <div className="max-w-[420px]">
      <audio ref={audioRef} src={attachment.url} preload="metadata" />

      <div className="flex items-center gap-3 rounded-xl bg-muted px-3 py-2.5">
        {/* Play/Pause button */}
        <Button
          variant="ghost"
          size="icon"
          onClick={togglePlay}
          className="flex-shrink-0 w-7 h-7 rounded-full bg-primary hover:bg-primary/90 text-primary-foreground flex items-center justify-center transition-colors"
        >
          {isPlaying
            ? <Pause className="h-3 w-3 fill-current" />
            : <Play className="h-3 w-3 fill-current ml-0.5" />
          }
        </Button>

        {/* Waveform */}
        <div
          className="relative cursor-pointer select-none flex-1 min-w-0 overflow-hidden has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring"
          style={{ height: WAVEFORM_MAX_H }}
        >
          <SeekSlider
            mediaRef={audioRef}
            currentTime={currentTime}
            duration={duration}
            label={t.weldchat.clipPlayer.seek}
            className="inset-y-0 h-full"
          />
          <svg
            viewBox={`0 0 ${WAVEFORM_BAR_COUNT * 4} ${WAVEFORM_MAX_H}`}
            preserveAspectRatio="none"
            className="w-full h-full"
          >
            {waveform.map(({ id, position, level }) => {
              const barProgress = position / waveform.length;
              const isPlayed = barProgress < progress;
              const barH = Math.max(3, Math.round(level * WAVEFORM_MAX_H));
              const x = position * 4;
              const y = (WAVEFORM_MAX_H - barH) / 2;
              return (
                <rect
                  key={id}
                  x={x}
                  y={y}
                  width={2.5}
                  height={barH}
                  rx={1.25}
                  className={isPlayed ? "fill-primary" : "fill-muted-foreground/30"}
                />
              );
            })}
          </svg>
        </div>

        {/* Time */}
        <span className="text-xs text-muted-foreground font-mono tabular-nums flex-shrink-0">
          {formatTime(isPlaying || currentTime > 0 ? currentTime : duration)}
        </span>

        {/* Actions */}
        <div className="flex items-center gap-0.5 flex-shrink-0">
          {transcription.offered && (transcription.running || transcription.canRequest) && (
            <Button
              variant="ghost"
              size="icon"
              onClick={transcription.request}
              disabled={!transcription.canRequest}
              className="w-7 h-7 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted-foreground/10 transition-colors flex items-center justify-center disabled:opacity-40"
              title={transcriptTitle}
              aria-label={transcriptTitle}
            >
              {transcription.running
                ? <Loader2 className="h-4 w-4 animate-spin" />
                : <Captions className="h-4 w-4" />
              }
            </Button>
          )}

          <Button
            variant="ghost"
            size="icon"
            onClick={cycleRate}
            className="w-7 h-7 text-xs font-semibold text-muted-foreground hover:text-foreground tabular-nums rounded-md hover:bg-muted-foreground/10 transition-colors flex items-center justify-center"
            title={t.weldchat.clipPlayer.playbackSpeed}
          >
            {PLAYBACK_RATES[rateIndex]}x
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="w-7 h-7 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted-foreground/10 transition-colors flex items-center justify-center">
                <MoreVertical className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-[160px]">
            <DropdownMenuItem asChild>
              <a href={attachment.url} download={attachment.fileName}>
                <Download className="h-3.5 w-3.5 mr-0.5" />
                {t.weldchat.clipPlayer.download}
              </a>
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={copyLink}
            >
              <Link2 className="h-3.5 w-3.5 mr-0.5" />
              {t.weldchat.clipPlayer.copyLink}
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => {
                if (navigator.share) {
                  // Rejects when the user dismisses the share sheet; nothing to do then.
                  navigator.share({ title: t.weldchat.clipPlayer.voiceClip, url: attachment.url }).catch(() => {});
                } else {
                  copyLink();
                }
              }}
            >
              <Share2 className="h-3.5 w-3.5 mr-0.5" />
              {t.weldchat.clipPlayer.shareClip}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <ClipTranscriptText transcript={attachment.transcript} />
    </div>
  );
}

// ============================================================================
// Video/Screen Clip Player
// ============================================================================

function VideoClipPlayer({ attachment, channelId, messageId }: Readonly<ClipPlayerProps>) {
  const { t } = useI18n();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [rateIndex, setRateIndex] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [isLightbox, setIsLightbox] = useState(false);
  const transcription = useClipTranscription({ attachment, channelId, messageId });

  const { isPlaying, currentTime, duration } = useMediaPlayback(videoRef, attachment.durationSeconds || 0);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (isPlaying) {
      video.pause();
    } else {
      void video.play();
    }
  }, [isPlaying]);

  const cycleRate = useCallback(() => {
    const next = (rateIndex + 1) % PLAYBACK_RATES.length;
    setRateIndex(next);
    if (videoRef.current) {
      videoRef.current.playbackRate = PLAYBACK_RATES[next];
    }
  }, [rateIndex]);

  const toggleMute = useCallback(() => {
    if (videoRef.current) {
      videoRef.current.muted = !isMuted;
      setIsMuted(!isMuted);
    }
  }, [isMuted]);

  const progress = duration > 0 ? (currentTime / duration) * 100 : 0;

  const openLightbox = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    // Pause inline player when opening lightbox
    if (videoRef.current && isPlaying) videoRef.current.pause();
    setIsLightbox(true);
  }, [isPlaying]);

  const closeLightbox = useCallback(() => {
    setIsLightbox(false);
  }, []);

  return (
    <div className="max-w-[400px]">
      {/* Video */}
      <div className="relative rounded-lg overflow-hidden bg-black group/video">
        <button
          type="button"
          aria-label={t.weldchat.clipPlayer.playPause}
          onClick={togglePlay}
          className="absolute inset-0 z-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white"
        />
        <video
          ref={videoRef}
          src={attachment.url}
          preload="metadata"
          playsInline
          className="w-full aspect-video object-contain"
        />

        {/* Center play overlay — only on hover */}
        {!isPlaying && (
          <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover/video:opacity-100 transition-opacity pointer-events-none">
            <div className="w-10 h-10 rounded-full bg-black/50 backdrop-blur-sm flex items-center justify-center">
              <Play className="h-4 w-4 text-white fill-current ml-0.5" />
            </div>
          </div>
        )}

        {/* Clip type badge */}
        <div className="pointer-events-none absolute top-2 left-2 bg-black/60 text-white text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded font-medium opacity-0 group-hover/video:opacity-100 transition-opacity">
          {attachment.clipType}
        </div>

        {/* Top-right icons */}
        <div className="absolute top-2 right-2 flex items-center gap-1 opacity-0 group-hover/video:opacity-100 transition-opacity">
          {transcription.canRequest && (
            <TranscriptButton
              onClick={transcription.request}
              title={transcription.failed ? t.weldchat.clipPlayer.retryTranscript : t.weldchat.clipPlayer.generateTranscript}
            />
          )}
          {transcription.offered && transcription.running && (
            <div className="p-1.5 rounded-md bg-black/60 text-white" title={t.weldchat.clipPlayer.generatingTranscriptBadge}>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            </div>
          )}
          <Button
            variant="ghost"
            size="icon"
            onClick={(e) => { e.stopPropagation(); openLightbox(e); }}
            className="p-1.5 rounded-md bg-black/60 text-white hover:bg-black/80 transition-colors"
            title={t.weldchat.clipPlayer.viewFullscreen}
          >
            <Maximize className="h-3.5 w-3.5" />
          </Button>
        </div>

        {/* Duration badge — always visible, hides when hover controls show */}
        <div className="pointer-events-none absolute bottom-2 right-2 bg-black/70 text-white text-xs px-1.5 py-0.5 rounded font-mono group-hover/video:opacity-0 transition-opacity">
          {formatTime(duration)}
        </div>

        {/* Bottom controls — appear on hover */}
        <div className="pointer-events-none absolute bottom-0 left-0 right-0 px-3 pb-2.5 pt-8 bg-gradient-to-t from-black/70 to-transparent opacity-0 group-hover/video:opacity-100 transition-opacity">
          {/* Seek bar */}
          <div className="relative w-full h-1 bg-white/25 rounded-full mb-2 group/seek hover:h-1.5 transition-all pointer-events-auto has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-white">
            <div
              className="h-full bg-white rounded-full transition-all duration-100"
              style={{ width: `${progress}%` }}
            />
            <SeekSlider
              mediaRef={videoRef}
              currentTime={currentTime}
              duration={duration}
              label={t.weldchat.clipPlayer.seek}
              className="-top-2 h-5"
            />
          </div>

          <div className="pointer-events-auto flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Button
                variant="ghost"
                size="icon"
                onClick={(e) => { e.stopPropagation(); togglePlay(); }}
                className="p-1 rounded text-white hover:bg-white/10 transition-colors"
              >
                {isPlaying
                  ? <Pause className="h-3.5 w-3.5" />
                  : <Play className="h-3.5 w-3.5 ml-0.5" />
                }
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onClick={(e) => { e.stopPropagation(); toggleMute(); }}
                className="p-1 rounded text-white/70 hover:text-white hover:bg-white/10 transition-colors"
              >
                {isMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
              </Button>
              <span className="text-white/60 text-[11px] font-mono tabular-nums">
                {formatTime(currentTime)} / {formatTime(duration)}
              </span>
            </div>
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                onClick={(e) => { e.stopPropagation(); cycleRate(); }}
                className="text-[11px] font-semibold text-white/60 hover:text-white px-1 py-0.5 rounded hover:bg-white/10 transition-colors tabular-nums"
              >
                {PLAYBACK_RATES[rateIndex]}x
              </Button>
            </div>
          </div>
        </div>
      </div>

      <ClipTranscriptText transcript={attachment.transcript} />

      {/* Lightbox */}
      {isLightbox && createPortal(
        <VideoLightbox attachment={attachment} onClose={closeLightbox} />,
        document.body,
      )}
    </div>
  );
}

// ============================================================================
// Video Lightbox
// ============================================================================

function VideoLightbox({ attachment, onClose }: Readonly<{ attachment: ChatClipAttachment; onClose: () => void }>) {
  const { t } = useI18n();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [rateIndex, setRateIndex] = useState(0);

  const { isPlaying, currentTime, duration } = useMediaPlayback(videoRef, attachment.durationSeconds || 0);

  // Auto-play on open
  useEffect(() => {
    videoRef.current?.play().catch(() => {});
  }, []);

  // Close on Escape
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onClose]);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (isPlaying) video.pause();
    else void video.play();
  }, [isPlaying]);

  const toggleMute = useCallback(() => {
    if (videoRef.current) {
      videoRef.current.muted = !isMuted;
      setIsMuted(!isMuted);
    }
  }, [isMuted]);

  const cycleRate = useCallback(() => {
    const next = (rateIndex + 1) % PLAYBACK_RATES.length;
    setRateIndex(next);
    if (videoRef.current) videoRef.current.playbackRate = PLAYBACK_RATES[next];
  }, [rateIndex]);

  const progress = duration > 0 ? (currentTime / duration) * 100 : 0;

  const [showControls, setShowControls] = useState(true);
  const hideTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  const resetHideTimer = useCallback(() => {
    setShowControls(true);
    if (hideTimeout.current) clearTimeout(hideTimeout.current);
    hideTimeout.current = setTimeout(() => {
      if (isPlaying) setShowControls(false);
    }, 2500);
  }, [isPlaying]);

  useEffect(() => {
    if (!isPlaying) setShowControls(true);
  }, [isPlaying]);

  useEffect(() => {
    return () => { if (hideTimeout.current) clearTimeout(hideTimeout.current); };
  }, []);

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/90 animate-in fade-in-0 duration-200"
      onPointerMove={resetHideTimer}
    >
      {/* Backdrop: click outside the video to close (Escape also closes) */}
      <button
        type="button"
        tabIndex={-1}
        aria-label={t.weldchat.clipPlayer.close}
        onClick={onClose}
        className="absolute inset-0 cursor-default"
      />

      {/* Video wrapper — controls are positioned relative to this */}
      <div className="relative max-w-[90vw] max-h-[90vh] rounded-lg overflow-hidden">
        <video
          ref={videoRef}
          src={attachment.url}
          playsInline
          onClick={togglePlay}
          className="w-full h-full object-contain cursor-pointer block"
        />

        {/* Play overlay (center) */}
        {!isPlaying && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="w-16 h-16 rounded-full bg-black/40 backdrop-blur-sm flex items-center justify-center">
              <Play className="h-7 w-7 text-white fill-current ml-1" />
            </div>
          </div>
        )}

        {/* Top bar — inside video */}
        <div className={cn(
          "absolute top-0 left-0 right-0 flex items-center justify-between px-4 py-3 bg-gradient-to-b from-black/70 to-transparent transition-opacity duration-300",
          showControls ? "opacity-100" : "opacity-0 pointer-events-none"
        )}>
          <div className="flex items-center gap-3">
            <span className="text-white/80 text-sm font-medium">{attachment.fileName}</span>
            <span className="text-white/40 text-xs uppercase tracking-wider">{attachment.clipType}</span>
          </div>
          <div className="flex items-center gap-1">
            <a
              href={attachment.url}
              download={attachment.fileName}
              className="p-2 rounded-md text-white/60 hover:text-white hover:bg-white/10 transition-colors"
              title={t.weldchat.clipPlayer.download}
              onClick={(e) => e.stopPropagation()}
            >
              <Download className="h-4 w-4" />
            </a>
            <Button
              variant="ghost"
              size="icon"
              onClick={onClose}
              className="p-2 rounded-md text-white/60 hover:text-white hover:bg-white/10 transition-colors"
              title={t.weldchat.clipPlayer.close}
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {/* Bottom controls — inside video */}
        <div className={cn(
          "absolute bottom-0 left-0 right-0 px-4 pb-3 pt-10 bg-gradient-to-t from-black/70 to-transparent transition-opacity duration-300",
          showControls ? "opacity-100" : "opacity-0 pointer-events-none"
        )}>
          {/* Seek bar */}
          <div className="relative w-full h-1 bg-white/25 rounded-full mb-2.5 group/seek hover:h-1.5 transition-all has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-white">
            <div
              className="h-full bg-white rounded-full transition-all duration-100 relative"
              style={{ width: `${progress}%` }}
            >
              <div className="absolute right-0 top-1/2 -translate-y-1/2 w-3 h-3 bg-white rounded-full opacity-0 group-hover/seek:opacity-100 transition-opacity shadow" />
            </div>
            <SeekSlider
              mediaRef={videoRef}
              currentTime={currentTime}
              duration={duration}
              label={t.weldchat.clipPlayer.seek}
              className="-top-2 h-5"
            />
          </div>

          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                size="icon"
                onClick={(e) => { e.stopPropagation(); togglePlay(); }}
                className="p-1.5 rounded-md text-white hover:bg-white/10 transition-colors"
              >
                {isPlaying
                  ? <Pause className="h-5 w-5" />
                  : <Play className="h-5 w-5 ml-0.5" />
                }
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onClick={(e) => { e.stopPropagation(); toggleMute(); }}
                className="p-1.5 rounded-md text-white/70 hover:text-white hover:bg-white/10 transition-colors"
              >
                {isMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </Button>
              <span className="text-white/60 text-xs font-mono tabular-nums ml-1">
                {formatTime(currentTime)} / {formatTime(duration)}
              </span>
            </div>
            <Button
              variant="ghost"
              onClick={(e) => { e.stopPropagation(); cycleRate(); }}
              className="text-xs font-semibold text-white/60 hover:text-white px-2 py-1 rounded-md hover:bg-white/10 transition-colors tabular-nums"
            >
              {PLAYBACK_RATES[rateIndex]}x
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// Transcript Button (for video overlay)
// ============================================================================

function TranscriptButton({ onClick, title }: Readonly<{ onClick: () => void; title: string }>) {
  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className="p-1.5 rounded-md bg-black/60 text-white hover:bg-black/80 transition-colors"
      title={title}
      aria-label={title}
    >
      <Captions className="h-3.5 w-3.5" />
    </Button>
  );
}

// ============================================================================
// Main Component
// ============================================================================

export function ClipPlayer({ attachment, channelId, messageId }: Readonly<ClipPlayerProps>) {
  if (attachment.clipType === 'audio') {
    return <AudioClipPlayer attachment={attachment} channelId={channelId} messageId={messageId} />;
  }
  return <VideoClipPlayer attachment={attachment} channelId={channelId} messageId={messageId} />;
}
