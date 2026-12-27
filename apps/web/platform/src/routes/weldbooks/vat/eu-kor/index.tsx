import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/vat/eu-kor/page';
import { WeldbooksListSkeleton } from '@/app/weldbooks/skeletons';

export const Route = createFileRoute('/weldbooks/vat/eu-kor/')({
  component: PageComponent,
  pendingComponent: WeldbooksListSkeleton,
});
