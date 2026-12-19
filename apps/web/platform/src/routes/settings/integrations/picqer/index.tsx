import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/integrations/picqer/page';
import { IntegrationDetailSkeleton } from '@/app/settings/integrations/skeletons';

export const Route = createFileRoute('/settings/integrations/picqer/')({
  component: PageComponent,
  pendingComponent: IntegrationDetailSkeleton,
});
