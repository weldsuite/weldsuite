import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/documents/review/page';
import { WeldbooksDocumentReviewSkeleton } from '@/app/weldbooks/skeletons';

export const Route = createFileRoute('/weldbooks/documents/$id/review/')({
  component: PageComponent,
  pendingComponent: WeldbooksDocumentReviewSkeleton,
});
