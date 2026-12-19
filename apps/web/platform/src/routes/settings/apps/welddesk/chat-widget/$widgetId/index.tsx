import { createFileRoute } from '@tanstack/react-router';
import WidgetEditPage from '@/app/welddesk/chat-widget/widget-edit-page';
import { DeskWidgetEditorSkeleton } from '@/app/settings/apps/welddesk/skeletons';

export const Route = createFileRoute('/settings/apps/welddesk/chat-widget/$widgetId/')({
  component: WidgetEditRouteComponent,
  pendingComponent: DeskWidgetEditorSkeleton,
});

function WidgetEditRouteComponent() {
  const { widgetId } = Route.useParams();
  return <WidgetEditPage widgetId={widgetId} />;
}
