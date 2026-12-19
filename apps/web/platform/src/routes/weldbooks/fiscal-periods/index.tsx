import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/fiscal-periods/page';
import { WeldbooksListSkeleton } from '@/app/weldbooks/skeletons';

export const Route = createFileRoute('/weldbooks/fiscal-periods/')({
  component: PageComponent,
  pendingComponent: WeldbooksListSkeleton,
});
