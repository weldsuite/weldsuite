import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/integrations/mcp-servers/page';
import { IntegrationDetailSkeleton } from '@/app/settings/integrations/skeletons';

export const Route = createFileRoute('/settings/integrations/mcp-servers/')({
  component: PageComponent,
  pendingComponent: IntegrationDetailSkeleton,
});
