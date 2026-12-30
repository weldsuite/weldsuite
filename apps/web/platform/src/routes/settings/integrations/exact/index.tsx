import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/integrations/exact/page';
import { IntegrationDetailSkeleton } from '@/app/settings/integrations/skeletons';

export const Route = createFileRoute('/settings/integrations/exact/')({
  component: PageComponent,
  pendingComponent: IntegrationDetailSkeleton,
});
