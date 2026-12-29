import { useEffect, useMemo, useRef, type CSSProperties } from 'react';
import { Check, Heart, Image as ImageIcon, Play, Video } from 'lucide-react';
import type { Photo } from '@weldsuite/app-api-client/schemas/photos';
import { Button } from '@weldsuite/ui/components/button';
import { InlineError } from '@weldsuite/ui/components/error-banner';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { isShownByBrowsers } from '../lib/photo-files';
import { durationLabel, groupByMonth, monthLabel, takenLabel, type PhotoGroup } from '../lib/photo-dates';
import type { PhotoSelection } from '../lib/use-photo-selection';

/** A panorama or a long screenshot is cut to fit a row. */
const NARROWEST = 0.56;
const WIDEST = 2.4;

export function rowShare({ width, height }: Pick<Photo, 'width' | 'height'>): number {
  if (!width || !height) return 1;
  return Math.min(WIDEST, Math.max(NARROWEST, width / height));
}

/** What a timeline shows of a photo; null when no browser can. A small original stands in for its missing picture. */
const tileSource = (photo: Photo) => photo.thumbUrl ?? (photo.kind === 'photo' && isShownByBrowsers(photo.mimeType) ? photo.url : null);

interface PhotoTileProps {
  photo: Photo;
  selected: boolean;
  /** Something is chosen: a press chooses, instead of opening. */
  selecting: boolean;
  onOpen?: (id: string) => void;
  onToggle?: (id: string, range?: boolean) => void;
}

function PhotoTile({ photo, selected, selecting, onOpen, onToggle }: Readonly<PhotoTileProps>) {
  const { t } = useI18n();
  const source = tileSource(photo);
  const share = rowShare(photo);
  const kind = photo.kind === 'video' ? t.weldphotos.video : t.weldphotos.photo;
  const label = `${photo.description ?? kind}, ${takenLabel(photo.takenAt)}`;
  const Placeholder = photo.kind === 'video' ? Video : ImageIcon;
  const choose = selecting || !onOpen;
  return (
    <li
      className="group @container relative h-(--photo-row) min-w-0 overflow-hidden rounded-sm bg-muted"
      style={{ flexGrow: share, flexBasis: `calc(var(--photo-row) * ${share})` }}
    >
      <button
        type="button"
        className="absolute inset-0 size-full outline-none focus-visible:ring-3 focus-visible:ring-ring focus-visible:ring-inset"
        aria-label={label}
        aria-pressed={choose ? selected : undefined}
        onClick={(event) => (choose ? onToggle?.(photo.id, event.shiftKey) : onOpen?.(photo.id))}
      >
        {source ? (
          <img
            src={source}
            alt=""
            loading="lazy"
            decoding="async"
            draggable={false}
            className={cn('size-full object-cover transition-transform duration-150 motion-reduce:transition-none', selected && 'scale-90 rounded-md')}
          />
        ) : (
          <span className="flex size-full flex-col items-center justify-center gap-2 p-2 text-muted-foreground">
            <Placeholder className="size-6" aria-hidden />
            <span className="max-w-full truncate text-xs">{photo.name}</span>
          </span>
        )}
      </button>
      {photo.kind === 'video' && (
        <span className="pointer-events-none absolute right-1.5 bottom-1.5 flex items-center gap-1 rounded-full bg-black/60 px-1.5 py-0.5 text-xs text-white tabular-nums">
          <Play className="size-3 fill-current" aria-hidden />
          {photo.durationMs ? durationLabel(photo.durationMs) : null}
        </span>
      )}
      {photo.isFavorite && (
        <Heart
          // On a narrow video the length fills the bottom: the heart goes above it.
          className={cn('pointer-events-none absolute bottom-1.5 left-1.5 size-4 fill-white text-white drop-shadow', photo.kind === 'video' && '@max-[7rem]:bottom-8')}
          aria-hidden
        />
      )}
      {onToggle && !(choose && !onOpen && !selected) && (
        <button
          type="button"
          aria-label={t.weldphotos.select.toggle.replace('{name}', label)}
          aria-pressed={selected}
          onClick={(event) => onToggle(photo.id, event.shiftKey)}
          className={cn(
            // 24px to see, 40px to press.
            'absolute top-1.5 left-1.5 flex size-6 items-center justify-center rounded-full border-2 border-white shadow-sm outline-none after:absolute after:-inset-2 focus-visible:ring-2 focus-visible:ring-ring',
            selected ? 'bg-primary text-primary-foreground' : 'bg-black/30 text-transparent',
            !selected && !selecting && 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100',
          )}
        >
          <Check className="size-3.5" strokeWidth={3} aria-hidden />
        </button>
      )}
    </li>
  );
}

/** Roughly how tall a month is before it is drawn, in row heights of about three photos each. */
const estimatedHeight = (count: number): CSSProperties => ({ containIntrinsicBlockSize: `auto calc(var(--photo-row) * ${Math.ceil(count / 4)} + 3rem)` });

interface PhotoGridProps extends Omit<PhotoTileProps, 'photo' | 'selected' | 'selecting'> {
  photos: readonly Photo[];
  selection?: PhotoSelection;
  hasMore?: boolean;
  loadingMore?: boolean;
  /** The last try to load more failed: `onMore` waits for the button. */
  moreFailed?: boolean;
  onMore?: () => void;
}

/** Photos by month, in rows that fill the width, each photo in its own shape. */
export function PhotoGrid({ photos, selection, onOpen, onToggle, hasMore = false, loadingMore = false, moreFailed = false, onMore }: Readonly<PhotoGridProps>) {
  const groups = useMemo(() => groupByMonth(photos), [photos]);
  const selecting = (selection?.photos.length ?? 0) > 0;
  return (
    <div className="space-y-6 [--photo-row:7rem] sm:[--photo-row:12rem]">
      {groups.map((group: PhotoGroup, index) => (
        <section
          key={group.month}
          aria-labelledby={`photos-${group.month}`}
          // The first months are on the screen when the page opens; drawing them later would only delay them.
          className={cn(index > 1 && '[content-visibility:auto]')}
          style={index > 1 ? estimatedHeight(group.photos.length) : undefined}
        >
          <h2 id={`photos-${group.month}`} className="pb-2 text-sm font-medium">
            {monthLabel(group.month)}
          </h2>
          <ul className="flex flex-wrap gap-1">
            {group.photos.map((photo) => (
              <PhotoTile
                key={photo.id}
                photo={photo}
                selected={selection?.has(photo.id) ?? false}
                selecting={selecting}
                onOpen={onOpen}
                onToggle={onToggle}
              />
            ))}
            {/* Takes what is left of the last row, so its photos keep their shape. */}
            <li aria-hidden className="grow-[1000000]" />
          </ul>
        </section>
      ))}
      <MorePhotos hasMore={hasMore} loading={loadingMore} failed={moreFailed} onMore={onMore} />
    </div>
  );
}

/** Asks for the next page a screen before the end is reached; after a failure only when the person asks. */
function MorePhotos({ hasMore, loading, failed, onMore }: Readonly<{ hasMore: boolean; loading: boolean; failed: boolean; onMore?: () => void }>) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const waiting = hasMore && !loading && !failed;
  useEffect(() => {
    const node = ref.current;
    if (!node || !waiting || !onMore) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) onMore();
      },
      { rootMargin: '1200px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [waiting, onMore]);
  if (!hasMore) return null;
  if (failed && !loading) {
    return (
      <div role="alert" className="flex flex-wrap items-center justify-center gap-3 py-2">
        <InlineError>{t.weldphotos.errors.load}</InlineError>
        <Button variant="outline" size="sm" onClick={onMore}>
          {t.common.actions.retry}
        </Button>
      </div>
    );
  }
  return (
    <div ref={ref} className="flex h-12 items-center justify-center text-muted-foreground">
      <InlineSpinner />
    </div>
  );
}
