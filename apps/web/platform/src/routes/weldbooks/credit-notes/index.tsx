import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/credit-notes/page';
import { WeldbooksListSkeleton } from '@/app/weldbooks/skeletons';

export const Route = createFileRoute('/weldbooks/credit-notes/')({
  component: PageComponent,
  pendingComponent: WeldbooksListSkeleton,
});
