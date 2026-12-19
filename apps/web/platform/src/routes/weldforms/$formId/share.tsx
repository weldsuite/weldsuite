import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldforms/share/page';
import { WeldformsShareSkeleton } from '@/app/weldforms/skeletons';

export const Route = createFileRoute('/weldforms/$formId/share')({
  component: PageComponent,
  pendingComponent: WeldformsShareSkeleton,
});
