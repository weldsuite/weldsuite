import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpanel/recordings/detail/page';
import { PanelRecordingDetailSkeleton } from '@/app/weldpanel/skeletons';

export const Route = createFileRoute('/weldpanel/recordings/$sessionId/')({
  component: PageComponent,
  pendingComponent: PanelRecordingDetailSkeleton,
});
