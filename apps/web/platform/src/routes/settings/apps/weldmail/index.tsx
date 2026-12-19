import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/apps/weldmail/page';
import { SettingsMailSkeleton } from '@/app/settings/apps/skeletons';

export const Route = createFileRoute('/settings/apps/weldmail/')({
  component: PageComponent,
  pendingComponent: SettingsMailSkeleton,
});
