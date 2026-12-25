import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldphotos/trash/page';
import { readPhotoSearch } from '@/app/weldphotos/lib/photo-search';
import { WeldPhotosSkeleton } from '@/app/weldphotos/skeletons';

export const Route = createFileRoute('/weldphotos/trash')({
  validateSearch: readPhotoSearch,
  component: PageComponent,
  pendingComponent: WeldPhotosSkeleton,
});
