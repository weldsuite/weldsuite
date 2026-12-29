import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Link, useNavigate } from '@tanstack/react-router';
import { Images, ImagePlus, MoreHorizontal, Pencil, Trash2, UserPlus } from 'lucide-react';
import { useCan } from '@weldsuite/permissions/react';
import type { PhotoAlbum } from '@weldsuite/app-api-client/schemas/photos';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@weldsuite/ui/components/dropdown-menu';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { PromptDialog } from '@weldsuite/ui/components/prompt-dialog';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { useAlbumMutations, usePhotoAlbum } from '@/hooks/queries/use-photo-queries';
import { useWorkspaceMemberDirectory } from '@/hooks/queries/use-settings-queries';
import { isGoneError } from '@/lib/api/is-gone-error';
import { useI18n } from '@/lib/i18n/provider';
import { PickPhotosDialog, ShareAlbumDialog, photoCount } from '../../components/album-dialogs';
import { PageBar } from '../../components/page-bar';
import { PhotoBrowser } from '../../components/photo-browser';
import { WeldPhotosSkeleton } from '../../skeletons';
import { usePhotoUpload } from '../../upload-context';

type OpenDialog = 'pick' | 'share' | 'rename' | 'delete' | null;

/** One line under the bar: how many photos, whose album, and who sees it. */
function AlbumFacts({ album }: Readonly<{ album: PhotoAlbum }>) {
  const { t } = useI18n();
  const texts = t.weldphotos.share;
  const members = useWorkspaceMemberDirectory(!album.isMine || album.access === 'people');
  const nameOf = (id: string) => {
    const member = members.data?.data.find((item) => item.userId === id);
    return member?.name || member?.email;
  };
  const who = () => {
    if (!album.isMine) {
      const owner = nameOf(album.ownerId);
      return owner ? texts.by.replace('{name}', owner) : texts.sharedWithYou;
    }
    if (album.access === 'people') {
      const names = (album.people ?? []).flatMap((id) => nameOf(id) ?? []);
      return names.length > 0 ? texts.with.replace('{names}', names.join(', ')) : texts.shared;
    }
    return album.access === 'workspace' ? texts.withEveryone : texts.private;
  };
  return (
    <p className="pb-4 text-sm text-muted-foreground">
      {photoCount(album.photoCount, t.weldphotos.count)} · {who()}
    </p>
  );
}

function AlbumDialogs({ album, open, onClose }: Readonly<{ album: PhotoAlbum; open: OpenDialog; onClose: () => void }>) {
  const { t } = useI18n();
  const texts = t.weldphotos.album;
  const navigate = useNavigate();
  const { update, remove } = useAlbumMutations();
  const failed = () => {
    toast.error(t.weldphotos.errors.save);
  };
  if (open === 'pick') return <PickPhotosDialog album={album} onClose={onClose} />;
  if (open === 'share') return <ShareAlbumDialog album={album} onClose={onClose} />;
  return (
    <>
      <PromptDialog
        open={open === 'rename'}
        onOpenChange={(next) => !next && onClose()}
        title={texts.rename}
        label={texts.name}
        defaultValue={album.name}
        onConfirm={async (name) => {
          try {
            await update.mutateAsync({ id: album.id, input: { name: name.slice(0, 200) } });
          } catch {
            failed();
            return false;
          }
        }}
      />
      <ConfirmDialog
        open={open === 'delete'}
        onOpenChange={(next) => !next && onClose()}
        title={texts.deleteTitle.replace('{album}', album.name)}
        description={texts.deleteDescription}
        confirmLabel={texts.delete}
        variant="destructive"
        onConfirm={async () => {
          try {
            await remove.mutateAsync(album.id);
            void navigate({ to: '/weldphotos/albums' });
          } catch {
            failed();
          }
        }}
      />
    </>
  );
}

/** One album: its photos, and for its owner who sees it. */
export default function AlbumPage({ albumId }: Readonly<{ albumId: string }>) {
  const { t } = useI18n();
  const texts = t.weldphotos;
  const albumsLabel = t.navigation.moduleSidebar.weldphotos.albums;
  const { data: album, isLoading, error, refetch } = usePhotoAlbum(albumId);
  const canChange = useCan('photos:update');
  const { setDropAlbum } = usePhotoUpload();
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const filter = useMemo(() => ({ albumId }), [albumId]);

  const canAdd = !!album?.canAdd && canChange;
  useEffect(() => {
    setDropAlbum(canAdd ? albumId : undefined);
    return () => setDropAlbum(undefined);
  }, [canAdd, albumId, setDropAlbum]);

  useBreadcrumbs([
    { label: 'WeldPhotos', href: '/weldphotos' },
    { label: albumsLabel, href: '/weldphotos/albums' },
    ...(album ? [{ label: album.name }] : []),
  ]);

  if (isLoading) return <WeldPhotosSkeleton />;
  if (!album && !isGoneError(error)) {
    return <ErrorState message={texts.errors.load} onRetry={() => void refetch()} className="m-auto" />;
  }
  if (!album) {
    return (
      <EmptyState
        icon={Images}
        {...texts.empty.albumGone}
        className="m-auto border-0"
        action={
          <Button variant="outline" size="sm" asChild>
            <Link to="/weldphotos/albums">{albumsLabel}</Link>
          </Button>
        }
      />
    );
  }

  const add = canAdd && (
    <Button size="sm" onClick={() => setDialog('pick')}>
      <ImagePlus />
      {texts.album.addPhotos}
    </Button>
  );
  const manages = album.isMine && canChange;
  return (
    <>
      <PhotoBrowser
        filter={filter}
        album={album}
        bar={
          <PageBar title={album.name}>
            {manages && (
              <Button variant="outline" size="sm" onClick={() => setDialog('share')}>
                <UserPlus />
                <span className="max-md:sr-only">{texts.share.button}</span>
              </Button>
            )}
            {add}
            {manages && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-sm" aria-label={texts.album.more}>
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={() => setDialog('rename')}>
                    <Pencil />
                    {texts.album.rename}
                  </DropdownMenuItem>
                  <DropdownMenuItem variant="destructive" onClick={() => setDialog('delete')}>
                    <Trash2 />
                    {texts.album.delete}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </PageBar>
        }
        intro={<AlbumFacts album={album} />}
        empty={{ icon: Images, ...texts.empty.album, action: add }}
      />
      <AlbumDialogs album={album} open={dialog} onClose={() => setDialog(null)} />
    </>
  );
}
