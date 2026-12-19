import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/business/page';
import { SettingsGeneralSkeleton } from '@/app/settings/skeletons';

export const Route = createFileRoute('/settings/business/')({
  component: PageComponent,
  pendingComponent: SettingsGeneralSkeleton,
});
