import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/documents/page';
import { WeldbooksListSkeleton } from '@/app/weldbooks/skeletons';

export const Route = createFileRoute('/weldbooks/documents/')({
  component: PageComponent,
  pendingComponent: WeldbooksListSkeleton,
});
