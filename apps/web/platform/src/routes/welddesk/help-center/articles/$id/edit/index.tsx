import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddesk/knowledge/[id]/edit/page';
import { DeskArticleEditorSkeleton } from '@/app/welddesk/skeletons';

export const Route = createFileRoute('/welddesk/help-center/articles/$id/edit/')({
  component: PageComponent,
  pendingComponent: DeskArticleEditorSkeleton,
});
