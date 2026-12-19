import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/integrations/google-calendar/page';
import { IntegrationDetailSkeleton } from '@/app/settings/integrations/skeletons';

export const Route = createFileRoute('/settings/integrations/google-calendar/')({
  component: PageComponent,
  pendingComponent: IntegrationDetailSkeleton,
});
