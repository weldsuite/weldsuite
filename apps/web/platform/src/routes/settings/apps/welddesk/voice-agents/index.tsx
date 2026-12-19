import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddesk/ai-agents/page';
import { DeskSettingsListSkeleton } from '@/app/settings/apps/welddesk/skeletons';

export const Route = createFileRoute('/settings/apps/welddesk/voice-agents/')({
  component: PageComponent,
  pendingComponent: DeskSettingsListSkeleton,
});
