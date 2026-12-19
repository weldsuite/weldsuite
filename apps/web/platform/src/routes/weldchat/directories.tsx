import { createFileRoute } from '@tanstack/react-router';
import DirectoriesPage from '@/app/weldchat/directories/page';
import { ChatDirectoriesSkeleton } from '@/app/weldchat/skeletons';

export const Route = createFileRoute('/weldchat/directories')({
  component: DirectoriesPage,
  pendingComponent: ChatDirectoriesSkeleton,
});
