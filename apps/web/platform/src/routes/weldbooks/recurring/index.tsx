import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/recurring/page';
import { WeldbooksListSkeleton } from '@/app/weldbooks/skeletons';

export const Route = createFileRoute('/weldbooks/recurring/')({
  component: PageComponent,
  pendingComponent: WeldbooksListSkeleton,
});
