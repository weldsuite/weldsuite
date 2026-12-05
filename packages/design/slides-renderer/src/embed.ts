/** YouTube and Vimeo addresses as embeddable players (privacy-friendly hosts, no cookies until played). */

export interface EmbedOptions {
  autoplay?: boolean;
  loop?: boolean;
  /** Seconds. */
  start?: number;
  end?: number;
  mute?: boolean;
}

export type EmbedKind = 'youtube' | 'vimeo';

export function parseEmbed(src: string): { kind: EmbedKind; id: string } | null {
  let url: URL;
  try {
    url = new URL(src);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.replace(/^www\./, '').replace(/^m\./, '');
  if (host === 'youtu.be') {
    const id = url.pathname.slice(1).split('/')[0] ?? '';
    return /^[\w-]{6,20}$/.test(id) ? { kind: 'youtube', id } : null;
  }
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const v = url.searchParams.get('v');
    const m = /^\/(?:embed|shorts|live)\/([\w-]{6,20})/.exec(url.pathname);
    const id = v ?? m?.[1] ?? '';
    return /^[\w-]{6,20}$/.test(id) ? { kind: 'youtube', id } : null;
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const m = /\/(?:video\/)?(\d{5,12})(?:\/|$)/.exec(url.pathname);
    return m ? { kind: 'vimeo', id: m[1]! } : null;
  }
  return null;
}

export function embedUrl(src: string, options: EmbedOptions = {}): string | null {
  const parsed = parseEmbed(src);
  if (!parsed) return null;
  const q = new URLSearchParams();
  if (parsed.kind === 'youtube') {
    q.set('rel', '0');
    q.set('playsinline', '1');
    if (options.autoplay) q.set('autoplay', '1');
    if (options.mute) q.set('mute', '1');
    if (options.start) q.set('start', String(Math.floor(options.start)));
    if (options.end) q.set('end', String(Math.floor(options.end)));
    if (options.loop) {
      q.set('loop', '1');
      q.set('playlist', parsed.id);
    }
    return `https://www.youtube-nocookie.com/embed/${parsed.id}?${q.toString()}`;
  }
  q.set('dnt', '1');
  if (options.autoplay) q.set('autoplay', '1');
  if (options.mute) q.set('muted', '1');
  if (options.loop) q.set('loop', '1');
  const hash = options.start ? `#t=${Math.floor(options.start)}s` : '';
  return `https://player.vimeo.com/video/${parsed.id}?${q.toString()}${hash}`;
}
