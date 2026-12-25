import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldphotos/albums/album/page';
import { readPhotoSearch } from '@/app/weldphotos/lib/photo-search';
import { WeldPhotosSkeleton } from '@/app/weldphotos/skeletons';

export const Route = createFileRoute('/weldphotos/albums/$albumId')({
  validateSearch: readPhotoSearch,
  component: AlbumRoute,
  pendingComponent: WeldPhotosSkeleton,
});

function AlbumRoute() {
  const { albumId } = Route.useParams();
  // Another album is another page: its dialogs and choices start anew.
  return <PageComponent key={albumId} albumId={albumId} />;
}
