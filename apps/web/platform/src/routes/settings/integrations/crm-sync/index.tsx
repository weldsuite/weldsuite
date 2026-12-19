import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/integrations/crm-sync/page';
import { IntegrationDetailSkeleton } from '@/app/settings/integrations/skeletons';

export const Route = createFileRoute('/settings/integrations/crm-sync/')({
  component: PageComponent,
  pendingComponent: IntegrationDetailSkeleton,
});
