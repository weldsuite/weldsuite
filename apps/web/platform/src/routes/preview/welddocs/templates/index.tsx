import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddocs/templates-page';
import { WeldDocsTemplatesSkeleton } from '@/app/welddocs/skeletons';

export const Route = createFileRoute('/preview/welddocs/templates/')({
  component: PageComponent,
  pendingComponent: WeldDocsTemplatesSkeleton,
});
