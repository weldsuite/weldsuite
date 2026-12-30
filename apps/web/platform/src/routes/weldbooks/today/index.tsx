import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/today/page';
import { WeldbooksColumnPageSkeleton } from '@/app/weldbooks/skeletons';

export const Route = createFileRoute('/weldbooks/today/')({
  component: PageComponent,
  pendingComponent: WeldbooksColumnPageSkeleton,
});
