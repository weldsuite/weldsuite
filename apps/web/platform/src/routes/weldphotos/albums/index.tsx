import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldphotos/albums/page';
import { WeldPhotosAlbumsSkeleton } from '@/app/weldphotos/skeletons';

export const Route = createFileRoute('/weldphotos/albums/')({
  component: PageComponent,
  pendingComponent: WeldPhotosAlbumsSkeleton,
});
