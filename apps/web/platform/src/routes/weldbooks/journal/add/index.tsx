import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/journal/add/page';
import { WeldbooksFormPageSkeleton } from '@/app/weldbooks/skeletons';

export const Route = createFileRoute('/weldbooks/journal/add/')({
  component: PageComponent,
  pendingComponent: WeldbooksFormPageSkeleton,
});
