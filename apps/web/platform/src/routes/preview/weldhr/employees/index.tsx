import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldhr/employees/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/preview/weldhr/employees/')({
  staticData: { breadcrumb: { labelKey: 'employees' } },
  component: PageComponent,
});
