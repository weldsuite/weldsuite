import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/today/questions/page';
import { WeldbooksColumnPageSkeleton } from '@/app/weldbooks/skeletons';

export const Route = createFileRoute('/weldbooks/today/questions/')({
  component: PageComponent,
  pendingComponent: WeldbooksColumnPageSkeleton,
});
