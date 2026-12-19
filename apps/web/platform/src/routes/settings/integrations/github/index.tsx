import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/integrations/github/page';
import { IntegrationDetailSkeleton } from '@/app/settings/integrations/skeletons';

export const Route = createFileRoute('/settings/integrations/github/')({
  component: PageComponent,
  pendingComponent: IntegrationDetailSkeleton,
});
