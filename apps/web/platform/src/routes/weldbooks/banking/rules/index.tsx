import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/banking/rules/page';
import { BankRulesSkeleton } from '@/app/weldbooks/banking/skeletons';

export const Route = createFileRoute('/weldbooks/banking/rules/')({
  component: PageComponent,
  pendingComponent: BankRulesSkeleton,
});
