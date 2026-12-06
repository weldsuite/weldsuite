import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldmerge/security/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/weldmerge/security/')({
  staticData: { breadcrumb: { labelKey: 'security' } },
  component: PageComponent,
});
