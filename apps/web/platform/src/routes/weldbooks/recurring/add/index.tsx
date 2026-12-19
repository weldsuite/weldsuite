import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/recurring/add/page';
import { WeldbooksFormPageSkeleton } from '@/app/weldbooks/skeletons';

export const Route = createFileRoute('/weldbooks/recurring/add/')({
  component: PageComponent,
  pendingComponent: WeldbooksFormPageSkeleton,
});
