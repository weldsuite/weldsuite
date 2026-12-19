import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldsign/templates/page';
import { SignTemplatesSkeleton } from '@/app/weldsign/skeletons';

export const Route = createFileRoute('/weldsign/templates/')({
  component: PageComponent,
  pendingComponent: SignTemplatesSkeleton,
});
