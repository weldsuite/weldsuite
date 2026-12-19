import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/home-page';
import { HomeSkeleton } from '@/app/skeletons';

export const Route = createFileRoute('/')({
  component: PageComponent,
  pendingComponent: HomeSkeleton,
});
