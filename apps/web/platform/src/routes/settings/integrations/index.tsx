import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/integrations/page';
import { IntegrationsListSkeleton } from '@/app/settings/integrations/skeletons';

export const Route = createFileRoute('/settings/integrations/')({
  component: PageComponent,
  pendingComponent: IntegrationsListSkeleton,
});
