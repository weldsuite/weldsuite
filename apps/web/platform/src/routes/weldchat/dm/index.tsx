import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldchat/dm/page';
import { ChatEmptyPaneSkeleton } from '@/app/weldchat/skeletons';

export const Route = createFileRoute('/weldchat/dm/')({
  component: PageComponent,
  pendingComponent: ChatEmptyPaneSkeleton,
});
