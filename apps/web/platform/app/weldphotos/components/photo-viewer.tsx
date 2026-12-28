import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Download, Info, X } from 'lucide-react';
import type { Photo } from '@weldsuite/app-api-client/schemas/photos';
import { Button } from '@weldsuite/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@weldsuite/ui/components/dialog';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { isShownByBrowsers } from '../lib/photo-files';
import { takenLabel } from '../lib/photo-dates';
import { PhotoInfo } from './photo-info';

/** How far a finger goes sideways before it means the next photo. */
const SWIPE_PIXELS = 60;
const LIGHT_BUTTON = 'text-white hover:bg-white/15 hover:text-white focus-visible:ring-white disabled:opacity-0';

/** What fills the viewer; null when no browser can show it. */
const viewerSource = (photo: Photo) => photo.previewUrl ?? (isShownByBrowsers(photo.mimeType) ? photo.url : null);

/** One photo or video, as large as fits. */
function Stage({ photo, onDownload }: Readonly<{ photo: Photo; onDownload: () => void }>) {
  const { t } = useI18n();
  const [failed, setFailed] = useState(false);
  const source = photo.kind === 'video' ? photo.url : viewerSource(photo);
  if (failed || !source) {
    return (
      <div className="flex max-w-sm flex-col items-center gap-4 px-6 text-center text-sm text-white/80">
        <p>{t.weldphotos.viewer.cannotShow}</p>
        <Button variant="secondary" onClick={onDownload}>
          <Download />
          {t.weldphotos.actions.download}
        </Button>
      </div>
    );
  }
  if (photo.kind === 'video') {
    return (
      // The people in it speak for themselves: a home video has no captions to offer.
      <video
        src={source}
        poster={photo.previewUrl ?? undefined}
        controls
        playsInline
        preload="metadata"
        className="max-h-full max-w-full"
        aria-label={photo.description ?? photo.name}
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <img
      src={source}
      alt={photo.description ?? takenLabel(photo.takenAt)}
      width={photo.width ?? undefined}
      height={photo.height ?? undefined}
      draggable={false}
      fetchPriority="high"
      className="h-auto max-h-full w-auto max-w-full object-contain select-none"
      onError={() => setFailed(true)}
    />
  );
}

/** Asks for the photos next to the open one, so they are there when it is their turn. */
function usePreload(photos: readonly (Photo | undefined)[]) {
  const sources = photos.flatMap((photo) => (photo?.kind === 'photo' ? (viewerSource(photo) ?? []) : [])).join('\n');
  useEffect(() => {
    for (const source of sources.split('\n').filter(Boolean)) new Image().src = source;
  }, [sources]);
}

export interface PhotoViewerProps {
  /** The open photo. */
  photo: Photo;
  /** The photos it is among. */
  photos: readonly Photo[];
  /** Where the open photo was in `photos`, when it is no longer among them. */
  place?: number;
  onShow: (id: string) => void;
  onClose: () => void;
  onDownload: (photo: Photo) => void;
  /** Asks for more photos when the end is near. */
  onMore?: () => void;
  /** Buttons for the open photo, before download and details. */
  actions?: ReactNode;
}

/** A photo over the whole screen: arrow keys, buttons or a swipe go to the next one. */
export function PhotoViewer({ photo, photos, place, onShow, onClose, onDownload, onMore, actions }: Readonly<PhotoViewerProps>) {
  const { t } = useI18n();
  const texts = t.weldphotos.viewer;
  const [showInfo, setShowInfo] = useState(false);
  const pressedAt = useRef<number | null>(null);
  const index = photos.findIndex((other) => other.id === photo.id);
  // A photo that left the list was before the one now in its place.
  const nextAt = index >= 0 ? index + 1 : place;
  const previousAt = index >= 0 ? index - 1 : (place ?? 0) - 1;
  const previous = previousAt >= 0 ? photos[previousAt] : undefined;
  const next = nextAt === undefined ? undefined : photos[nextAt];
  usePreload([next, previous]);

  const nearEnd = (nextAt ?? 0) > photos.length - 5;
  useEffect(() => {
    if (nearEnd) onMore?.();
  }, [nearEnd, onMore]);

  const show = useCallback(
    (other: Photo | undefined) => {
      if (other) onShow(other.id);
    },
    [onShow],
  );

  const onKeyDown = (event: KeyboardEvent) => {
    // Arrows in a text field move its cursor, on a video they seek.
    if (event.target instanceof HTMLElement && event.target.closest('input, textarea, video')) return;
    if (event.key === 'ArrowLeft') show(previous);
    if (event.key === 'ArrowRight') show(next);
  };
  const onPointerUp = (event: PointerEvent) => {
    const from = pressedAt.current;
    pressedAt.current = null;
    if (from === null || Math.abs(event.clientX - from) < SWIPE_PIXELS) return;
    show(event.clientX < from ? next : previous);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        data-fullscreen-dialog
        showCloseButton={false}
        onKeyDown={onKeyDown}
        className="top-0 left-0 flex h-dvh w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none border-0 bg-black p-0 text-white sm:max-w-none"
      >
        <div className="flex h-14 shrink-0 items-center gap-1 px-2">
          <Button variant="ghost" size="icon" className={LIGHT_BUTTON} aria-label={t.common.actions.close} onClick={onClose}>
            <X />
          </Button>
          <div className="min-w-0 flex-1 px-1">
            <DialogTitle className="truncate text-sm font-medium">{takenLabel(photo.takenAt)}</DialogTitle>
            <DialogDescription className="sr-only">{photo.name}</DialogDescription>
          </div>
          {actions}
          <Button variant="ghost" size="icon" className={LIGHT_BUTTON} aria-label={t.weldphotos.actions.download} onClick={() => onDownload(photo)}>
            <Download />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className={cn(LIGHT_BUTTON, showInfo && 'bg-white/15')}
            aria-label={texts.details}
            aria-pressed={showInfo}
            onClick={() => setShowInfo((shown) => !shown)}
          >
            <Info />
          </Button>
        </div>
        <div className="flex min-h-0 flex-1 max-md:flex-col">
          <div
            className="relative flex min-h-0 min-w-0 flex-1 touch-pan-y touch-pinch-zoom items-center justify-center"
            onPointerDown={(event) => {
              pressedAt.current = event.pointerType === 'mouse' ? null : event.clientX;
            }}
            onPointerUp={onPointerUp}
            onPointerCancel={() => {
              pressedAt.current = null;
            }}
          >
            <Stage key={photo.id} photo={photo} onDownload={() => onDownload(photo)} />
            <Button
              variant="ghost"
              size="icon"
              className={cn(LIGHT_BUTTON, 'absolute top-1/2 left-2 size-10 -translate-y-1/2 rounded-full bg-black/40')}
              aria-label={texts.previous}
              disabled={!previous}
              onClick={() => show(previous)}
            >
              <ChevronLeft />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className={cn(LIGHT_BUTTON, 'absolute top-1/2 right-2 size-10 -translate-y-1/2 rounded-full bg-black/40')}
              aria-label={texts.next}
              disabled={!next}
              onClick={() => show(next)}
            >
              <ChevronRight />
            </Button>
          </div>
          {showInfo && (
            <aside aria-label={texts.details} className="shrink-0 overflow-y-auto bg-background text-foreground max-md:max-h-1/2 md:w-80">
              <PhotoInfo key={photo.id} photo={photo} />
            </aside>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export const VIEWER_BUTTON_CLASS = LIGHT_BUTTON;
