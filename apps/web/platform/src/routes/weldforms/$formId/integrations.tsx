import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldforms/integrations/page';
import { WeldformsIntegrationsSkeleton } from '@/app/weldforms/skeletons';

export const Route = createFileRoute('/weldforms/$formId/integrations')({
  component: PageComponent,
  pendingComponent: WeldformsIntegrationsSkeleton,
});
