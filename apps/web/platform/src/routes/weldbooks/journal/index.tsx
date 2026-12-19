import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/journal/page';
import { WeldbooksListSkeleton } from '@/app/weldbooks/skeletons';

export const Route = createFileRoute('/weldbooks/journal/')({
  component: PageComponent,
  pendingComponent: WeldbooksListSkeleton,
});
