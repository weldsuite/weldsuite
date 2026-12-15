import { createFileRoute } from '@tanstack/react-router';
import PageView from '@/app/weldknow/page/page-view';

// As /weldknow/page/$pageId, which reads its own (strict) params.
export const Route = createFileRoute('/preview/weldknow/page/$pageId/')({
  component: function PreviewWeldKnowPage() {
    const { pageId } = Route.useParams();
    return <PageView pageId={pageId} />;
  },
});
