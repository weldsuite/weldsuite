import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/banking/import/page';
import { BankImportSkeleton } from '@/app/weldbooks/banking/skeletons';

export const Route = createFileRoute('/weldbooks/banking/import/')({
  component: PageComponent,
  pendingComponent: BankImportSkeleton,
});
