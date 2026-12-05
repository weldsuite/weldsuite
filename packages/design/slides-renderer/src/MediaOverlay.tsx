/**
 * Plays a slide's video or audio element over the slide: a `<video>` or
 * `<audio>` for files (with trim, loop and volume), and an embedded player
 * for YouTube and Vimeo addresses, loaded only when the media starts so a
 * deck never contacts those hosts before the presenter plays it.
 */

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { MediaRef } from '@weldsuite/slides-engine';
import { embedUrl, parseEmbed } from './embed';

export interface MediaCommand {
  action: 'play' | 'pause' | 'stop';
  /** Increases with every command, so repeating one still counts. */
  n: number;
}

export interface MediaLabels {
  play?: string;
  pause?: string;
  /** Title of an embedded player's frame. */
  frame?: string;
}

export interface MediaOverlayProps {
  media: MediaRef;
  /** Box on the slide, in percent. */
  box: { left: number; top: number; width: number; height: number };
  resolveSrc?: (src: string) => string | null;
  command?: MediaCommand | null;
  /** The slide is the one on screen: autoplay starts, leaving pauses. */
  active: boolean;
  /** Alt text of the element. */
  label?: string;
  labels?: MediaLabels;
}

export function MediaOverlay({ media, box, resolveSrc, command, active, label, labels }: MediaOverlayProps) {
  const embed = parseEmbed(media.src) ? media.src : null;
  const [playing, setPlaying] = useState(false);
  const ref = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const seen = useRef(0);
  const startS = (media.start ?? 0) / 1000;
  const endS = media.end ? media.end / 1000 : undefined;

  // The slide appears or goes: autoplay, or stop.
  useEffect(() => {
    if (active && media.autoplay) setPlaying(true);
    if (!active) setPlaying(false);
  }, [active, media.autoplay]);

  // Commands from the slide's animations.
  useEffect(() => {
    if (!command || command.n === seen.current) return;
    seen.current = command.n;
    if (!active) return;
    if (command.action === 'play') setPlaying(true);
    else {
      setPlaying(false);
      if (command.action === 'stop' && ref.current) ref.current.currentTime = startS;
    }
  }, [command, active, startS]);

  // The element follows `playing`.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (playing) {
      if (el.currentTime < startS) el.currentTime = startS;
      // Older engines return nothing from play(); Promise.resolve covers both.
      Promise.resolve(el.play()).catch(() => setPlaying(false));
    } else el.pause();
  }, [playing, startS]);

  const style: CSSProperties = { position: 'absolute', left: `${box.left}%`, top: `${box.top}%`, width: `${box.width}%`, height: `${box.height}%`, pointerEvents: 'auto' };
  const toggle = (e: { stopPropagation(): void }): void => {
    e.stopPropagation();
    setPlaying((v) => !v);
  };

  if (embed) {
    const url = playing ? embedUrl(embed, { autoplay: true, loop: media.loop, start: startS, end: endS, mute: media.volume === 0 }) : null;
    return (
      <div style={style} role="presentation" onClick={(e) => e.stopPropagation()}>
        {url ? (
          <iframe
            src={url}
            title={labels?.frame ?? label ?? 'Video'}
            allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
            referrerPolicy="strict-origin-when-cross-origin"
            allowFullScreen
            style={{ width: '100%', height: '100%', border: 0 }}
          />
        ) : (
          <button type="button" aria-label={labels?.play ?? 'Play'} onClick={toggle} style={{ width: '100%', height: '100%', background: 'transparent', border: 0, cursor: 'pointer' }} />
        )}
      </div>
    );
  }

  const url = resolveSrc?.(media.src) ?? null;
  if (!url) return null;
  const onTime = (): void => {
    const el = ref.current;
    if (!el || endS === undefined || el.currentTime < endS) return;
    if (media.loop) el.currentTime = startS;
    else {
      el.pause();
      setPlaying(false);
    }
  };
  const common = {
    src: url,
    preload: 'metadata' as const,
    loop: media.loop && endS === undefined,
    onTimeUpdate: onTime,
    onEnded: () => setPlaying(false),
    onLoadedMetadata: () => {
      const el = ref.current;
      if (!el) return;
      if (media.volume !== undefined) el.volume = Math.min(1, Math.max(0, media.volume));
      if (startS) el.currentTime = startS;
    },
  };
  if (media.kind === 'audio') {
    return (
      <div style={{ ...style, display: media.hideWhenStopped && !playing ? 'none' : undefined, pointerEvents: 'none' }}>
        <audio ref={ref} {...common} aria-label={label} />
      </div>
    );
  }
  return (
    <div style={style} onClick={toggle} role="presentation">
      <video ref={ref} {...common} playsInline aria-label={label} poster={media.poster ? (resolveSrc?.(media.poster) ?? undefined) : undefined} style={{ width: '100%', height: '100%', objectFit: 'contain', background: '#000' }} />
    </div>
  );
}
