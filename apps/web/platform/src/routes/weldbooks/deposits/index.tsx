import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/deposits/page';
import { WeldbooksListSkeleton } from '@/app/weldbooks/skeletons';

export const Route = createFileRoute('/weldbooks/deposits/')({
  component: PageComponent,
  pendingComponent: WeldbooksListSkeleton,
});
