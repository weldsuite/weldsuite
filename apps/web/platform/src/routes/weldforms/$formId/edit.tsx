import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldforms/form/edit/page';
import { WeldformsEditSkeleton } from '@/app/weldforms/skeletons';

export const Route = createFileRoute('/weldforms/$formId/edit')({
  component: PageComponent,
  pendingComponent: WeldformsEditSkeleton,
});
