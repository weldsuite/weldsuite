import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/integrations/[id]/page';
import { IntegrationDetailSkeleton } from '@/app/settings/integrations/skeletons';

export const Route = createFileRoute('/settings/integrations/$id/')({
  component: PageComponent,
  pendingComponent: IntegrationDetailSkeleton,
});
