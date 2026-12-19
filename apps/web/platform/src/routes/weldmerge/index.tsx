import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldmerge/page';
import { MergeInboxSkeleton } from '@/app/weldmerge/skeletons';

export const Route = createFileRoute('/weldmerge/')({
  component: PageComponent,
  pendingComponent: MergeInboxSkeleton,
});
