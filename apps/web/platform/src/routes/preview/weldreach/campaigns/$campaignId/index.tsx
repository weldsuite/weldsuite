import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldreach/campaigns/[campaignId]/page';

export const Route = createFileRoute('/preview/weldreach/campaigns/$campaignId/')({
  validateSearch: (search: Record<string, unknown>): { tab?: string } => ({
    tab: typeof search.tab === 'string' ? search.tab : undefined,
  }),
  component: PageComponent,
});
