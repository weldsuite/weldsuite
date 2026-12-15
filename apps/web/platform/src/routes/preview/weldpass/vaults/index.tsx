import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpass/passwords/vaults/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/preview/weldpass/vaults/')({
  staticData: { breadcrumb: { labelKey: 'vaults' } },
  component: PageComponent,
});
