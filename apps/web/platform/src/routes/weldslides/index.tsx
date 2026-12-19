import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldslides/page';
import { WeldSlidesHomeSkeleton } from '@/app/weldslides/skeletons';

export const Route = createFileRoute('/weldslides/')({
  component: PageComponent,
  pendingComponent: WeldSlidesHomeSkeleton,
});
