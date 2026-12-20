import { useState } from 'react';
import { Puzzle } from 'lucide-react';
import { isUserAppLogoUrl } from '@weldsuite/app-api-client/schemas/user-apps';
import { LucideDynamicIcon } from '@weldsuite/ui/components/lucide-dynamic-icon';
import { getAppApiUrl } from '@/lib/api/public-env';
import { cn } from '@/lib/utils';

/** Where the API serves the images apps ship as their icon (`/public/user-apps/<code>/_icon/<version>`). */
const SERVED_ICON_PREFIX = '/public/user-apps/';

/**
 * The image a WeldApp's `icon` points at, or null when it names a Lucide
 * icon. An image the app ships in its bundle is served by the API, so its
 * path is resolved against the API's origin, which need not be the SPA's.
 */
export function userAppIconSrc(icon: string | null | undefined, apiBase: string = getAppApiUrl()): string | null {
  const value = icon?.trim();
  if (!value || !isUserAppLogoUrl(value)) return null;
  if (!value.startsWith(SERVED_ICON_PREFIX)) return value;
  try {
    return new URL(value, apiBase).toString();
  } catch {
    return value;
  }
}

/**
 * A WeldApp's icon: the image it ships (or a logo URL), else the Lucide icon
 * it names, else the puzzle piece. An image that fails to load also falls
 * back to the puzzle piece.
 */
export function UserAppIcon({
  icon,
  className = 'h-6 w-6',
  alt = '',
}: Readonly<{ icon?: string | null; className?: string; alt?: string }>) {
  const src = userAppIconSrc(icon);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const fallback = <Puzzle className={className} aria-hidden />;
  if (src) {
    if (failedSrc === src) return fallback;
    return (
      <img
        src={src}
        alt={alt}
        className={cn(className, 'object-contain')}
        decoding="async"
        draggable={false}
        onError={() => setFailedSrc(src)}
      />
    );
  }
  if (!icon) return fallback;
  return <LucideDynamicIcon name={icon} className={className} fallback={fallback} />;
}
