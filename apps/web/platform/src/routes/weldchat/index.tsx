import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldchat/page';
import { ChatHomeSkeleton } from '@/app/weldchat/skeletons';

export const Route = createFileRoute('/weldchat/')({
  component: PageComponent,
  pendingComponent: ChatHomeSkeleton,
});
