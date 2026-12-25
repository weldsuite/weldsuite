import { useState } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { BookImage, Images, Plus } from 'lucide-react';
import { useCan } from '@weldsuite/permissions/react';
import type { PhotoAlbum } from '@weldsuite/app-api-client/schemas/photos';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { usePhotoAlbums } from '@/hooks/queries/use-photo-queries';
import { useI18n } from '@/lib/i18n/provider';
import { ACCESS_ICONS, NewAlbumDialog, photoCount } from '../components/album-dialogs';
import { PageBar } from '../components/page-bar';
import { ALBUM_GRID_CLASS, AlbumCardsSkeleton } from '../skeletons';

function AlbumCard({ album }: Readonly<{ album: PhotoAlbum }>) {
  const { t } = useI18n();
  const AccessIcon = album.access === 'private' ? null : ACCESS_ICONS[album.access];
  return (
    <li className="min-w-0">
      <Link to="/weldphotos/albums/$albumId" params={{ albumId: album.id }} className="group block rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring">
        <span className="flex aspect-square items-center justify-center overflow-hidden rounded-xl bg-muted text-muted-foreground">
          {album.coverUrl ? (
            <img src={album.coverUrl} alt="" loading="lazy" decoding="async" className="size-full object-cover transition-opacity group-hover:opacity-90" />
          ) : (
            <Images className="size-8" aria-hidden />
          )}
        </span>
        <span className="mt-2 block truncate text-sm font-medium">{album.name}</span>
        <span className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
          <span>{photoCount(album.photoCount, t.weldphotos.count)}</span>
          {AccessIcon && (
            <span className="flex items-center gap-1">
              <AccessIcon className="size-3" aria-hidden />
              {album.isMine ? t.weldphotos.share.shared : t.weldphotos.share.sharedWithYou}
            </span>
          )}
        </span>
      </Link>
    </li>
  );
}

/** The person's albums and those shared with them. */
export default function AlbumsPage() {
  const { t } = useI18n();
  const texts = t.weldphotos;
  const canCreate = useCan('photos:update');
  const navigate = useNavigate();
  const albums = usePhotoAlbums();
  const [naming, setNaming] = useState(false);

  const create = canCreate && (
    <Button size="sm" onClick={() => setNaming(true)}>
      <Plus />
      {texts.album.new}
    </Button>
  );
  const body = () => {
    if (albums.isLoading) return <AlbumCardsSkeleton />;
    if (albums.isError && !albums.data) return <ErrorState message={texts.errors.load} onRetry={() => void albums.refetch()} retryLabel={t.common.actions.retry} className="py-16" />;
    if (!albums.data?.length) return <EmptyState icon={BookImage} {...texts.empty.albums} action={create} className="mt-4 border-0 py-20" />;
    return (
      <ul className={ALBUM_GRID_CLASS}>
        {albums.data.map((album) => (
          <AlbumCard key={album.id} album={album} />
        ))}
      </ul>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageBar title={t.navigation.moduleSidebar.weldphotos.albums}>{create}</PageBar>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 pt-2">{body()}</div>
      <NewAlbumDialog open={naming} onOpenChange={setNaming} onCreated={(album) => void navigate({ to: '/weldphotos/albums/$albumId', params: { albumId: album.id } })} />
    </div>
  );
}
