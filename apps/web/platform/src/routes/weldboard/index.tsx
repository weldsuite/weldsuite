import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldboard/page';
import { WeldBoardHomeSkeleton } from '@/app/weldboard/skeletons';

export const Route = createFileRoute('/weldboard/')({
  component: PageComponent,
  pendingComponent: WeldBoardHomeSkeleton,
});
