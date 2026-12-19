import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/bills/[id]/edit/page';
import { WeldbooksFormPageSkeleton } from '@/app/weldbooks/skeletons';

export const Route = createFileRoute('/weldbooks/bills/$id/edit/')({
  component: PageComponent,
  pendingComponent: WeldbooksFormPageSkeleton,
});
