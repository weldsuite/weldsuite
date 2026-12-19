import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldsign/page';
import { SignHomeSkeleton } from '@/app/weldsign/skeletons';

export const Route = createFileRoute('/weldsign/')({
  component: PageComponent,
  pendingComponent: SignHomeSkeleton,
});
