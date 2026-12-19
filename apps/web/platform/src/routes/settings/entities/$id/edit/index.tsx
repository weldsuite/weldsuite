import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/entities/edit-page';
import { SettingsEntityFormSkeleton } from '@/app/settings/skeletons';

export const Route = createFileRoute('/settings/entities/$id/edit/')({
  validateSearch: (search: Record<string, unknown>): { tab?: string } => ({
    tab: typeof search.tab === 'string' ? search.tab : undefined,
  }),
  component: PageComponent,
  pendingComponent: SettingsEntityFormSkeleton,
});
