import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldsheets/templates-page';
import { OfficeTemplatesSkeleton } from '@/components/office-home/skeletons';

export const Route = createFileRoute('/weldsheets/templates/')({
  component: PageComponent,
  pendingComponent: OfficeTemplatesSkeleton,
});
