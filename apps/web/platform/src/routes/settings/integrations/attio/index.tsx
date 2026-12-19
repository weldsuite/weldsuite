import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/integrations/attio/page';
import { IntegrationDetailSkeleton } from '@/app/settings/integrations/skeletons';

export const Route = createFileRoute('/settings/integrations/attio/')({
  component: PageComponent,
  pendingComponent: IntegrationDetailSkeleton,
});
