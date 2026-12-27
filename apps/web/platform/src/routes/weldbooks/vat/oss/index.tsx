import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/vat/oss/page';
import { WeldbooksListSkeleton } from '@/app/weldbooks/skeletons';

export const Route = createFileRoute('/weldbooks/vat/oss/')({
  component: PageComponent,
  pendingComponent: WeldbooksListSkeleton,
});
