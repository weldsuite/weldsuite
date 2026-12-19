import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/to-process/page';
import { WeldbooksColumnPageSkeleton } from '@/app/weldbooks/skeletons';

export const Route = createFileRoute('/weldbooks/to-process/')({
  component: PageComponent,
  pendingComponent: WeldbooksColumnPageSkeleton,
});
