import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/integrations/outlook-calendar/page';
import { IntegrationDetailSkeleton } from '@/app/settings/integrations/skeletons';

export const Route = createFileRoute('/settings/integrations/outlook-calendar/')({
  component: PageComponent,
  pendingComponent: IntegrationDetailSkeleton,
});
