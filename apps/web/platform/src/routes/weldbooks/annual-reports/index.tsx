import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/annual-reports/page';
import { WeldbooksListSkeleton } from '@/app/weldbooks/skeletons';

export const Route = createFileRoute('/weldbooks/annual-reports/')({
  component: PageComponent,
  pendingComponent: WeldbooksListSkeleton,
});
