import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddesk/knowledge/[id]/page';
import { DeskArticleSkeleton } from '@/app/welddesk/skeletons';

export const Route = createFileRoute('/welddesk/help-center/articles/$id/')({
  component: PageComponent,
  pendingComponent: DeskArticleSkeleton,
});
