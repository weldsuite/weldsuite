import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/today/done/page';
import { WeldbooksColumnPageSkeleton } from '@/app/weldbooks/skeletons';

export const Route = createFileRoute('/weldbooks/today/done/')({
  component: PageComponent,
  pendingComponent: WeldbooksColumnPageSkeleton,
});
