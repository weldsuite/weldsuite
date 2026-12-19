import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/apps/weldpass/page';
import { SettingsTwoTabsSkeleton } from '@/app/settings/apps/skeletons';

export const Route = createFileRoute('/settings/apps/weldpass')({
  validateSearch: (search: Record<string, unknown>): { tab?: string } => ({
    tab: typeof search.tab === 'string' ? search.tab : undefined,
  }),
  component: PageComponent,
  pendingComponent: SettingsTwoTabsSkeleton,
});
