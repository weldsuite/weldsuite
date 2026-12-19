import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/settings/invoice-templates/[id]/page';
import { InvoiceTemplateDesignerSkeleton } from '@/app/weldbooks/settings/invoice-templates/skeletons';

export const Route = createFileRoute('/settings/entities/$id/invoice-templates/$templateId/')({
  component: PageComponent,
  pendingComponent: InvoiceTemplateDesignerSkeleton,
});
