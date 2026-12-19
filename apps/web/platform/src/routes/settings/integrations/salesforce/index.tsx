import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/integrations/salesforce/page';
import { IntegrationDetailSkeleton } from '@/app/settings/integrations/skeletons';

export const Route = createFileRoute('/settings/integrations/salesforce/')({
  component: PageComponent,
  pendingComponent: IntegrationDetailSkeleton,
});
