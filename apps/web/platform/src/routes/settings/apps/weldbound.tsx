import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/apps/weldbound/page';

export const Route = createFileRoute('/settings/apps/weldbound')({
  validateSearch: (search: Record<string, unknown>): { tab?: string } => ({
    tab: typeof search.tab === 'string' ? search.tab : undefined,
  }),
  component: PageComponent,
});
