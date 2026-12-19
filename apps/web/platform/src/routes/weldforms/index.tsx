import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldforms/page';
import { WeldformsListSkeleton } from '@/app/weldforms/skeletons';

export const Route = createFileRoute('/weldforms/')({
  component: PageComponent,
  pendingComponent: WeldformsListSkeleton,
});
