import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/settings/invoice-templates/page';
import { InvoiceTemplatesSkeleton } from '@/app/weldbooks/settings/invoice-templates/skeletons';

export const Route = createFileRoute('/settings/entities/$id/invoice-templates/')({
  component: PageComponent,
  pendingComponent: InvoiceTemplatesSkeleton,
});
