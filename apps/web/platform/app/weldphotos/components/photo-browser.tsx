import { useCallback, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { useRouter } from '@tanstack/react-router';
import { Download, FolderPlus, Heart, ImageMinus, ImageUp, RotateCcw, Trash2, X, type LucideIcon } from 'lucide-react';
import { getLocale } from '@weldsuite/i18n';
import { useCan } from '@weldsuite/permissions/react';
import type { Photo, PhotoAlbum, PhotoFilter } from '@weldsuite/app-api-client/schemas/photos';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { useAlbumMutations, usePhoto, usePhotoMutations, usePhotos } from '@/hooks/queries/use-photo-queries';
import { plural } from '@/lib/i18n/plural';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { downloadPhotos } from '../lib/download-photo';
import { usePhotoSearch } from '../lib/use-photo-search';
import { usePhotoSelection } from '../lib/use-photo-selection';
import { PhotoRowsSkeleton } from '../skeletons';
import { AddToAlbumDialog } from './album-dialogs';
import { PhotoGrid } from './photo-grid';
import { PhotoViewer, VIEWER_BUTTON_CLASS } from './photo-viewer';

/** The open photo, kept in the address: the browser's Back closes it, and its link opens it. */
function useOpenPhoto(photos: readonly Photo[], loading: boolean) {
  const { search, set } = usePhotoSearch();
  const router = useRouter();
  const openedHere = useRef(false);
  const id = search.photo;
  const at = photos.findIndex((photo) => photo.id === id);
  const listed = at >= 0 ? photos[at] : undefined;
  // Where the open photo was, for when it leaves the list while it is open (a favourite that no longer is one).
  const [last, setLast] = useState<{ photo: Photo; place: number }>();
  if (listed && (last?.photo !== listed || last.place !== at)) setLast({ photo: listed, place: at });
  const left = last?.photo.id === id ? last : undefined;
  const linked = usePhoto(id, !listed && !loading);
  const open = useCallback(
    (next: string) => {
      openedHere.current = true;
      set({ photo: next }, false);
    },
    [set],
  );
  const show = useCallback((next: string) => set({ photo: next }), [set]);
  const close = useCallback(() => {
    if (openedHere.current) router.history.back();
    else set({ photo: undefined });
    openedHere.current = false;
  }, [router, set]);
  return { photo: id ? (listed ?? linked.data ?? left?.photo) : undefined, place: left?.place, open, show, close };
}

interface Action {
  key: string;
  label: string;
  icon: LucideIcon;
  /** The icon is filled: it is on. */
  on?: boolean;
  destructive?: boolean;
  run: (photos: Photo[]) => void;
}

/** What the person may do with these photos here. */
function useActions({ trashed, album, onRemoved, onAdded }: { trashed: boolean; album?: PhotoAlbum; onRemoved: () => void; onAdded: () => void }) {
  const { t } = useI18n();
  const texts = t.weldphotos;
  const canUpdate = useCan('photos:update');
  const canDelete = useCan('photos:delete');
  const { favorite, trash, restore, purge, removeFromAlbum } = usePhotoMutations();
  const { update: updateAlbum } = useAlbumMutations();
  const [adding, setAdding] = useState<string[] | null>(null);
  const [purging, setPurging] = useState<string[] | null>(null);
  const idsOf = (photos: readonly Photo[]) => photos.map((photo) => photo.id);
  const failed = { onError: () => toast.error(texts.errors.save) };
  const count = (n: number, forms: { one: string; other: string }) => plural(n, forms, getLocale());

  const toTrash = (photos: Photo[]) => {
    const ids = idsOf(photos);
    onRemoved();
    trash.mutate(ids, {
      ...failed,
      onSuccess: (gone) =>
        toast.success(count(gone.length, texts.trash.moved), {
          action: { label: texts.actions.undo, onClick: () => restore.mutate(ids, failed) },
        }),
    });
  };
  const download = (photos: readonly Photo[]) => void downloadPhotos(photos).catch(() => toast.error(texts.errors.download));

  const actionsFor = (photos: readonly Photo[]): Action[] => {
    const mine = photos.length > 0 && photos.every((photo) => photo.isMine);
    if (trashed) {
      if (!canDelete) return [];
      return [
        {
          key: 'restore',
          label: texts.trash.restore,
          icon: RotateCcw,
          run: (chosen) => {
            onRemoved();
            restore.mutate(idsOf(chosen), { ...failed, onSuccess: (back) => toast.success(count(back.length, texts.trash.restored)) });
          },
        },
        { key: 'purge', label: texts.trash.purge, icon: Trash2, destructive: true, run: (chosen) => setPurging(idsOf(chosen)) },
      ];
    }
    const actions: Action[] = [];
    if (mine && canUpdate) {
      const all = photos.every((photo) => photo.isFavorite);
      actions.push(
        {
          key: 'favorite',
          label: all ? texts.actions.unfavorite : texts.actions.favorite,
          icon: Heart,
          on: all,
          run: (chosen) => favorite.mutate({ ids: idsOf(chosen), favorite: !all }, failed),
        },
        { key: 'album', label: texts.actions.addToAlbum, icon: FolderPlus, run: (chosen) => setAdding(idsOf(chosen)) },
      );
    }
    if (album?.isMine && canUpdate && photos.length === 1) {
      actions.push({
        key: 'cover',
        label: texts.actions.useAsCover,
        icon: ImageUp,
        run: ([photo]) =>
          updateAlbum.mutate({ id: album.id, input: { coverPhotoId: photo.id } }, { ...failed, onSuccess: () => toast.success(texts.album.coverSet) }),
      });
    }
    if (album && canUpdate && (album.isMine || mine)) {
      actions.push({
        key: 'remove',
        label: texts.actions.removeFromAlbum,
        icon: ImageMinus,
        run: (chosen) => {
          onRemoved();
          removeFromAlbum.mutate({ albumId: album.id, ids: idsOf(chosen) }, failed);
        },
      });
    }
    if (mine && canDelete) actions.push({ key: 'trash', label: texts.actions.trash, icon: Trash2, destructive: true, run: toTrash });
    return actions;
  };

  const dialogs = (
    <>
      {adding && <AddToAlbumDialog ids={adding} onClose={() => setAdding(null)} onAdded={onAdded} />}
      <ConfirmDialog
        open={purging !== null}
        onOpenChange={(open) => !open && setPurging(null)}
        title={count(purging?.length ?? 0, texts.trash.purgeTitle)}
        description={texts.trash.purgeDescription}
        confirmLabel={texts.trash.purge}
        variant="destructive"
        onConfirm={async () => {
          onRemoved();
          await purge.mutateAsync(purging ?? []).catch(failed.onError);
          setPurging(null);
        }}
      />
    </>
  );
  return { actionsFor, download, dialogs };
}

/** The bar over the page while photos are chosen. */
function SelectionBar({ photos, actions, onDownload, onClear }: Readonly<{ photos: Photo[]; actions: Action[]; onDownload: () => void; onClear: () => void }>) {
  const { t } = useI18n();
  const texts = t.weldphotos;
  return (
    <div role="toolbar" aria-label={texts.select.actions} className="flex h-14 shrink-0 items-center gap-1 border-b bg-background px-4">
      <Button variant="ghost" size="icon" aria-label={texts.select.clear} onClick={onClear}>
        <X />
      </Button>
      <p className="mr-auto text-sm font-medium" aria-live="polite">
        {plural(photos.length, texts.select.count, getLocale())}
      </p>
      {[...actions, { key: 'download', label: texts.actions.download, icon: Download, run: onDownload }].map(({ key, label, icon: Icon, run }) => (
        <Button key={key} variant="ghost" size="sm" className="max-md:size-9 max-md:p-0" onClick={() => run(photos)}>
          <Icon />
          <span className="max-md:sr-only">{label}</span>
        </Button>
      ))}
    </div>
  );
}

export interface PhotoBrowserProps {
  filter: PhotoFilter;
  month?: string;
  album?: PhotoAlbum;
  /** The bar at the top, while nothing is chosen. */
  bar: ReactNode;
  /** Under the bar, above the photos. */
  intro?: ReactNode;
  /** Shown when there are no photos. */
  empty: { title: string; description?: string; action?: ReactNode; icon?: LucideIcon };
}

/** A page of photos: the bar, the photos by month, choosing several, and the open one. */
export function PhotoBrowser({ filter, month, album, bar, intro, empty }: Readonly<PhotoBrowserProps>) {
  const { t } = useI18n();
  const { photos, isLoading, isError, hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage, refetch } = usePhotos(filter, month);
  const selection = usePhotoSelection(photos);
  const { photo, place, open, show, close } = useOpenPhoto(photos, isLoading);
  const { search } = usePhotoSearch();
  const trashed = filter.view === 'trash';

  // The open photo leaves the page: go on with the one next to it.
  const onRemoved = () => {
    selection.clear();
    if (!search.photo) return;
    const at = photos.findIndex((other) => other.id === search.photo);
    const beside = photos[at + 1] ?? photos[at - 1];
    if (at >= 0 && beside) show(beside.id);
    else close();
  };
  const { actionsFor, download, dialogs } = useActions({ trashed, album, onRemoved, onAdded: selection.clear });
  const more = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);
  // The viewer asks by itself: not again after a failure.
  const moreForViewer = isFetchNextPageError ? undefined : more;

  const body = () => {
    if (isLoading) return <PhotoRowsSkeleton />;
    if (isError && photos.length === 0) {
      return <ErrorState message={t.weldphotos.errors.load} onRetry={() => void refetch()} retryLabel={t.common.actions.retry} className="py-16" />;
    }
    if (photos.length === 0) return <EmptyState {...empty} className="mt-4 border-0 py-20" />;
    return <PhotoGrid photos={photos} selection={selection} onOpen={open} onToggle={selection.toggle} hasMore={hasNextPage} loadingMore={isFetchingNextPage} moreFailed={isFetchNextPageError} onMore={more} />;
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {selection.photos.length > 0 ? (
        <SelectionBar photos={selection.photos} actions={actionsFor(selection.photos)} onDownload={() => download(selection.photos)} onClear={selection.clear} />
      ) : (
        bar
      )}
      <div className="min-h-0 flex-1 overflow-y-auto p-4 pt-2">
        {intro}
        {body()}
      </div>
      {photo && (
        <PhotoViewer
          photo={photo}
          photos={photos}
          place={place}
          onShow={show}
          onClose={close}
          onDownload={(chosen) => download([chosen])}
          onMore={moreForViewer}
          actions={actionsFor([photo]).map(({ key, label, icon: Icon, on, run }) => (
            <Button key={key} variant="ghost" size="icon" className={VIEWER_BUTTON_CLASS} aria-label={label} title={label} onClick={() => run([photo])}>
              <Icon className={cn(on && 'fill-current')} />
            </Button>
          ))}
        />
      )}
      {dialogs}
    </div>
  );
}
