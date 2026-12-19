import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/w9/page';
import { W9Skeleton } from '@/app/w9/skeletons';

export const Route = createFileRoute('/w9/$token')({
  component: PageComponent,
  pendingComponent: W9Skeleton,
});
