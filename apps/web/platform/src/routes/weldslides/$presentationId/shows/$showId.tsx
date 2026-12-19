import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldslides/shows/page';
import { WeldSlidesShowResultsSkeleton } from '@/app/weldslides/skeletons';

export const Route = createFileRoute('/weldslides/$presentationId/shows/$showId')({ component: PageComponent,
  pendingComponent: WeldSlidesShowResultsSkeleton,
});
