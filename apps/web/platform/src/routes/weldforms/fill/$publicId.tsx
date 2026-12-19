import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldforms/fill/page';
import { WeldformsFillSkeleton } from '@/app/weldforms/skeletons';

export const Route = createFileRoute('/weldforms/fill/$publicId')({
  component: PageComponent,
  pendingComponent: WeldformsFillSkeleton,
});
