import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Globe, ImagePlus, Lock, Plus, Users, type LucideIcon } from 'lucide-react';
import { getLocale } from '@weldsuite/i18n';
import type { AlbumAccess, PhotoAlbum } from '@weldsuite/app-api-client/schemas/photos';
import { ALBUM_ACCESS } from '@weldsuite/app-api-client/schemas/photos';
import { Button } from '@weldsuite/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { Label } from '@weldsuite/ui/components/label';
import { MultiSelect } from '@weldsuite/ui/components/multi-select';
import { PromptDialog } from '@weldsuite/ui/components/prompt-dialog';
import { RadioGroup, RadioGroupItem } from '@weldsuite/ui/components/radio-group';
import { Switch } from '@weldsuite/ui/components/switch';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { useWorkspace } from '@/contexts/workspace-context';
import { useWorkspaceMemberDirectory } from '@/hooks/queries/use-settings-queries';
import { useAlbumMutations, usePhotoAlbums, usePhotoMutations, usePhotos } from '@/hooks/queries/use-photo-queries';
import { useAuth } from '@/lib/auth';
import { plural } from '@/lib/i18n/plural';
import { useI18n } from '@/lib/i18n/provider';
import { usePhotoSelection } from '../lib/use-photo-selection';
import { usePhotoUpload } from '../upload-context';
import { PhotoRowsSkeleton } from '../skeletons';
import { PhotoGrid } from './photo-grid';

/** The dialog that asks for an album's name; gives the new album to `onCreated`. */
export function NewAlbumDialog({ open, onOpenChange, onCreated }: Readonly<{ open: boolean; onOpenChange: (open: boolean) => void; onCreated: (album: PhotoAlbum) => void }>) {
  const { t } = useI18n();
  const texts = t.weldphotos.album;
  const { create } = useAlbumMutations();
  return (
    <PromptDialog
      open={open}
      onOpenChange={onOpenChange}
      title={texts.new}
      label={texts.name}
      placeholder={texts.namePlaceholder}
      confirmLabel={texts.create}
      onConfirm={async (name) => {
        try {
          onCreated(await create.mutateAsync({ name: name.slice(0, 200) }));
        } catch {
          toast.error(t.weldphotos.errors.save);
          return false;
        }
      }}
    />
  );
}

/** Puts photos in one of the albums the person may add to, or in a new one. */
export function AddToAlbumDialog({ ids, onClose, onAdded }: Readonly<{ ids: readonly string[]; onClose: () => void; onAdded?: () => void }>) {
  const { t } = useI18n();
  const texts = t.weldphotos.album;
  const albums = usePhotoAlbums();
  const { addToAlbum } = usePhotoMutations();
  const [naming, setNaming] = useState(false);
  const choices = albums.data?.filter((album) => album.canAdd) ?? [];

  const add = (album: PhotoAlbum) =>
    addToAlbum.mutate(
      { albumId: album.id, ids },
      {
        onSuccess: () => {
          toast.success(texts.added.replace('{album}', album.name));
          onAdded?.();
          onClose();
        },
        onError: () => toast.error(t.weldphotos.errors.save),
      },
    );

  if (naming) return <NewAlbumDialog open onOpenChange={(open) => !open && !addToAlbum.isPending && setNaming(false)} onCreated={add} />;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t.weldphotos.actions.addToAlbum}</DialogTitle>
          <DialogDescription>{texts.addHint}</DialogDescription>
        </DialogHeader>
        <div className="-mx-2 max-h-80 overflow-y-auto">
          <AlbumChoice icon={<Plus className="size-5" aria-hidden />} name={texts.new} onClick={() => setNaming(true)} />
          {albums.isLoading && <InlineSpinner />}
          {choices.map((album) => (
            <AlbumChoice
              key={album.id}
              icon={album.coverUrl ? <img src={album.coverUrl} alt="" className="size-full object-cover" /> : <ImagePlus className="size-5" aria-hidden />}
              name={album.name}
              detail={photoCount(album.photoCount, t.weldphotos.count)}
              disabled={addToAlbum.isPending}
              onClick={() => add(album)}
            />
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function AlbumChoice({ icon, name, detail, disabled, onClick }: Readonly<{ icon: React.ReactNode; name: string; detail?: string; disabled?: boolean; onClick: () => void }>) {
  return (
    <Button variant="ghost" className="h-auto w-full justify-start gap-3 px-2 py-2" disabled={disabled} onClick={onClick}>
      <span className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted text-muted-foreground">{icon}</span>
      <span className="min-w-0 text-left">
        <span className="block truncate">{name}</span>
        {detail && <span className="block text-xs font-normal text-muted-foreground">{detail}</span>}
      </span>
    </Button>
  );
}

/** "1 photo", "12 photos" */
export function photoCount(count: number, texts: { one: string; other: string }): string {
  return plural(count, texts, getLocale());
}

export const ACCESS_ICONS: Record<AlbumAccess, LucideIcon> = { private: Lock, people: Users, workspace: Globe };

/** Who sees an album, and whether they may add photos of their own. */
export function ShareAlbumDialog({ album, onClose }: Readonly<{ album: PhotoAlbum; onClose: () => void }>) {
  const { t } = useI18n();
  const texts = t.weldphotos.share;
  const { userId } = useAuth();
  const { currentWorkspace } = useWorkspace();
  const members = useWorkspaceMemberDirectory();
  const { update } = useAlbumMutations();
  const [access, setAccess] = useState<AlbumAccess>(album.access);
  const [people, setPeople] = useState<string[]>(album.people ?? []);
  const [othersCanAdd, setOthersCanAdd] = useState(album.othersCanAdd);

  const options = useMemo(
    () =>
      (members.data?.data ?? [])
        .filter((member) => member.userId !== userId && (!member.status || member.status.toUpperCase() === 'ACTIVE'))
        .map((member) => ({ value: member.userId, label: member.name || member.email || member.userId, description: member.email ?? undefined })),
    [members.data, userId],
  );
  const everyone = currentWorkspace?.name ? texts.everyoneIn.replace('{workspace}', currentWorkspace.name) : texts.everyone;
  const labels: Record<AlbumAccess, string> = { private: texts.private, people: texts.people, workspace: everyone };

  const save = () =>
    update.mutate(
      { id: album.id, input: { access, othersCanAdd, people: access === 'people' ? people : [] } },
      {
        onSuccess: () => {
          toast.success(texts.saved);
          onClose();
        },
        onError: () => toast.error(t.weldphotos.errors.save),
      },
    );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{texts.title}</DialogTitle>
          <DialogDescription>{texts.description}</DialogDescription>
        </DialogHeader>
        <RadioGroup value={access} onValueChange={(value) => setAccess(value as AlbumAccess)} aria-label={texts.who} className="gap-1">
          {ALBUM_ACCESS.map((option) => {
            const Icon = ACCESS_ICONS[option];
            return (
              <Label key={option} className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-2.5 font-normal hover:bg-muted">
                <RadioGroupItem value={option} />
                <Icon className="size-4 text-muted-foreground" aria-hidden />
                {labels[option]}
              </Label>
            );
          })}
        </RadioGroup>
        {access === 'people' && (
          <MultiSelect modal options={options} value={people} onChange={setPeople} placeholder={texts.choosePeople} aria-label={texts.people} emptyText={texts.noPeople} />
        )}
        {access !== 'private' && (
          <Label className="flex items-center justify-between gap-4 px-2 font-normal">
            {texts.othersCanAdd}
            <Switch checked={othersCanAdd} onCheckedChange={setOthersCanAdd} />
          </Label>
        )}
        {album.access !== 'private' && access !== album.access && access !== 'workspace' && <p className="px-2 text-sm text-muted-foreground">{texts.narrowing}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t.common.actions.cancel}
          </Button>
          <Button onClick={save} disabled={update.isPending || (access === 'people' && people.length === 0)}>
            {t.common.actions.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const LIBRARY = { view: 'library' } as const;

/** Chooses from the person's own photos what goes into an album. */
export function PickPhotosDialog({ album, onClose }: Readonly<{ album: PhotoAlbum; onClose: () => void }>) {
  const { t } = useI18n();
  const texts = t.weldphotos.album;
  const { photos, isLoading, hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = usePhotos(LIBRARY);
  const selection = usePhotoSelection(photos);
  const { addToAlbum } = usePhotoMutations();
  const { canUpload, choose } = usePhotoUpload();
  const chosen = selection.photos.length;

  const add = () =>
    addToAlbum.mutate(
      { albumId: album.id, ids: selection.photos.map((photo) => photo.id) },
      { onSuccess: onClose, onError: () => toast.error(t.weldphotos.errors.save) },
    );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex h-[min(48rem,calc(100dvh-2rem))] flex-col sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{texts.addPhotos}</DialogTitle>
          <DialogDescription>{texts.pickHint}</DialogDescription>
        </DialogHeader>
        <div className="-mx-6 min-h-0 flex-1 overflow-y-auto px-6 [--photo-row:8rem]">
          {isLoading ? (
            <PhotoRowsSkeleton />
          ) : (
            <PhotoGrid photos={photos} selection={selection} onToggle={selection.toggle} hasMore={hasNextPage} loadingMore={isFetchingNextPage} moreFailed={isFetchNextPageError} onMore={() => void fetchNextPage()} />
          )}
          {!isLoading && photos.length === 0 && <p className="py-10 text-center text-sm text-muted-foreground">{t.weldphotos.empty.library.title}</p>}
        </div>
        <DialogFooter>
          {canUpload && (
            <Button
              variant="outline"
              className="sm:mr-auto"
              onClick={() => {
                choose(album.id);
                onClose();
              }}
            >
              {texts.uploadNew}
            </Button>
          )}
          <Button onClick={add} disabled={chosen === 0 || addToAlbum.isPending}>
            {chosen === 0 ? texts.addPhotos : photoCount(chosen, texts.addCount)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
