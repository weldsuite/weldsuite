import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldphotos/page';
import { readPhotoSearch } from '@/app/weldphotos/lib/photo-search';
import { WeldPhotosSkeleton } from '@/app/weldphotos/skeletons';

export const Route = createFileRoute('/weldphotos/favorites')({
  validateSearch: readPhotoSearch,
  component: () => <PageComponent view="favorites" />,
  pendingComponent: WeldPhotosSkeleton,
});
