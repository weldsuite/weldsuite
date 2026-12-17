import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldhr/payroll/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/preview/weldhr/payroll/')({
  staticData: { breadcrumb: { labelKey: 'payroll' } },
  component: PageComponent,
});
