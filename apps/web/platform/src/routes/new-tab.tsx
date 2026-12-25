import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/new-tab/page';
import { NewTabSkeleton } from '@/app/new-tab/skeletons';

export const Route = createFileRoute('/new-tab')({
  component: PageComponent,
  pendingComponent: NewTabSkeleton,
});
