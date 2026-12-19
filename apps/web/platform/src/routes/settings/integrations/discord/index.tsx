import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddesk/settings/integrations/discord/page';
import { IntegrationDetailSkeleton } from '@/app/settings/integrations/skeletons';

export const Route = createFileRoute('/settings/integrations/discord/')({
  component: PageComponent,
  pendingComponent: IntegrationDetailSkeleton,
});
