import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/tax-calendar/page';
import { WeldbooksListSkeleton } from '@/app/weldbooks/skeletons';

export const Route = createFileRoute('/weldbooks/tax-calendar/')({
  component: PageComponent,
  pendingComponent: WeldbooksListSkeleton,
});
