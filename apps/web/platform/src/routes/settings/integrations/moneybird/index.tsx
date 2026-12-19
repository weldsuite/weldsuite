import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/integrations/moneybird/page';
import { IntegrationDetailSkeleton } from '@/app/settings/integrations/skeletons';

export const Route = createFileRoute('/settings/integrations/moneybird/')({
  component: PageComponent,
  pendingComponent: IntegrationDetailSkeleton,
});
