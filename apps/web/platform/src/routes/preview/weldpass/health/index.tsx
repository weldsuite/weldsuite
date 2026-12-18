import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpass/passwords/health/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/preview/weldpass/health/')({
  staticData: { breadcrumb: { labelKey: 'passwordHealth' } },
  validateSearch: (search: Record<string, unknown>): { item?: string } => ({
    item: typeof search.item === 'string' && search.item ? search.item : undefined,
  }),
  component: PageComponent,
});
