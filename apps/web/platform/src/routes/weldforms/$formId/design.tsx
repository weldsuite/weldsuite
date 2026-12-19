import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldforms/form/design/page';
import { WeldformsDesignSkeleton } from '@/app/weldforms/skeletons';

export const Route = createFileRoute('/weldforms/$formId/design')({
  component: PageComponent,
  pendingComponent: WeldformsDesignSkeleton,
});
