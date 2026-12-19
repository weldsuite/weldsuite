import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/integrations/hubspot/page';
import { IntegrationDetailSkeleton } from '@/app/settings/integrations/skeletons';

export const Route = createFileRoute('/settings/integrations/hubspot/')({
  component: PageComponent,
  pendingComponent: IntegrationDetailSkeleton,
});
