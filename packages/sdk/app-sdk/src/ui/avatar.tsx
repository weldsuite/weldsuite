import { useState, type CSSProperties } from 'react';
import { cn } from './cn';

export interface AvatarProps {
  /** Whose avatar: gives the initials and the image's description. */
  name: string;
  /** The picture; the initials show when it is missing or fails to load. */
  src?: string | null;
  /** Width and height in pixels: 22 in lists and panel headers (the default). */
  size?: number;
  className?: string;
}

/**
 * First and last initial, as the platform shows them: "Sam Rivera" → "SR".
 * Words that don't start with a letter or digit, like "(sample)", don't count.
 */
export function initialsOf(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter((word) => /^[\p{L}\p{N}]/u.test(word));
  if (words.length === 0) return '?';
  const first = Array.from(words[0])[0] ?? '';
  const last = words.length > 1 ? (Array.from(words[words.length - 1])[0] ?? '') : '';
  return (first + last).toUpperCase();
}

/** The platform's record avatar: a rounded square with a photo or initials. */
export function Avatar({ name, src, size = 22, className }: Readonly<AvatarProps>) {
  // The source that failed to load, so a new src gets its own try.
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const style = { '--wui-avatar-size': `${size}px` } as CSSProperties;
  const showImage = !!src && failedSrc !== src;
  return (
    <span data-slot="avatar" className={cn('wui-avatar', className)} style={style}>
      {showImage ? (
        <img src={src} alt="" className="wui-avatar__image" onError={() => setFailedSrc(src)} />
      ) : (
        <span className="wui-avatar__initials" aria-hidden>
          {initialsOf(name)}
        </span>
      )}
    </span>
  );
}
