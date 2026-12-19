import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/entities/add-page';
import { SettingsEntityFormSkeleton } from '@/app/settings/skeletons';

export const Route = createFileRoute('/settings/entities/add/')({
  component: PageComponent,
  pendingComponent: SettingsEntityFormSkeleton,
});
