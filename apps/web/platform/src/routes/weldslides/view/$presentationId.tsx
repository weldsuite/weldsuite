import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldslides/view/page';
import { WeldSlidesViewSkeleton } from '@/app/weldslides/skeletons';

export const Route = createFileRoute('/weldslides/view/$presentationId')({ component: PageComponent,
  pendingComponent: WeldSlidesViewSkeleton,
});
