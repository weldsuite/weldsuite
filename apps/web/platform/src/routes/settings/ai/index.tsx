import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/ai/page';
import { SettingsAiSkeleton } from '@/app/settings/skeletons';

export const Route = createFileRoute('/settings/ai/')({
  component: PageComponent,
  pendingComponent: SettingsAiSkeleton,
});
