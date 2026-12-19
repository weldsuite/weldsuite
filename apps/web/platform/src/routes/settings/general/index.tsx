import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/general/page';
import { SettingsGeneralSkeleton } from '@/app/settings/skeletons';

export const Route = createFileRoute('/settings/general/')({
  component: PageComponent,
  pendingComponent: SettingsGeneralSkeleton,
});
