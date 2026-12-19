import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldslides/presenter/page';
import { WeldSlidesPresenterSkeleton } from '@/app/weldslides/skeletons';

export const Route = createFileRoute('/weldslides/$presentationId/presenter')({ component: PageComponent,
  pendingComponent: WeldSlidesPresenterSkeleton,
});
