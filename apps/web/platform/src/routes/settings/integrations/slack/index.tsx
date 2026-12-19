import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/integrations/slack/page';
import { IntegrationDetailSkeleton } from '@/app/settings/integrations/skeletons';

export const Route = createFileRoute('/settings/integrations/slack/')({
  component: PageComponent,
  pendingComponent: IntegrationDetailSkeleton,
});
