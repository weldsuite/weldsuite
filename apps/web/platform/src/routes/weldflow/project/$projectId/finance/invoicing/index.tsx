import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/finance/invoicing/page';
import { FlowFinanceInvoicingSkeleton } from '@/app/weldflow/project/[projectId]/sections-skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/finance/invoicing/')({
  component: PageComponent,
  pendingComponent: FlowFinanceInvoicingSkeleton,
});
