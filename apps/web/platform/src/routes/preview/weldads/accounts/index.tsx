import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldads/accounts/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/preview/weldads/accounts/')({
  staticData: { breadcrumb: { labelKey: 'adAccounts' } },
  component: PageComponent,
});
