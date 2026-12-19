import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/appstore/page';
import { AppStoreSkeleton } from '@/app/appstore/skeletons';

export const Route = createFileRoute('/appstore/')({
  component: PageComponent,
  pendingComponent: AppStoreSkeleton,
});
