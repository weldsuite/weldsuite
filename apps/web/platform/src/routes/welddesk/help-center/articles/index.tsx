import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddesk/knowledge/page';
import { DeskArticlesSkeleton } from '@/app/welddesk/skeletons';

export const Route = createFileRoute('/welddesk/help-center/articles/')({
  component: PageComponent,
  pendingComponent: DeskArticlesSkeleton,
});
