import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldboard/board/page';
import { WeldBoardSkeleton } from '@/app/weldboard/skeletons';

export const Route = createFileRoute('/weldboard/$boardId/')({
  component: PageComponent,
  pendingComponent: WeldBoardSkeleton,
});
