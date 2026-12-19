import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/apps/weldbound/page';
import { SettingsBoundSkeleton } from '@/app/settings/apps/skeletons';

export const Route = createFileRoute('/settings/apps/weldbound')({
  validateSearch: (search: Record<string, unknown>): { tab?: string } => ({
    tab: typeof search.tab === 'string' ? search.tab : undefined,
  }),
  component: PageComponent,
  pendingComponent: SettingsBoundSkeleton,
});
