import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldslides/present/page';
import { WeldSlidesPresentSkeleton } from '@/app/weldslides/skeletons';

export const Route = createFileRoute('/weldslides/$presentationId/present')({ component: PageComponent,
  pendingComponent: WeldSlidesPresentSkeleton,
});
