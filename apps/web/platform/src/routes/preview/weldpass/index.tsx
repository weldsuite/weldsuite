import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpass/passwords/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/preview/weldpass/')({
  staticData: { breadcrumb: { labelKey: 'passwords' } },
  validateSearch: (search: Record<string, unknown>): { vault?: string; item?: string } => ({
    vault: typeof search.vault === 'string' && search.vault ? search.vault : undefined,
    item: typeof search.item === 'string' && search.item ? search.item : undefined,
  }),
  component: PageComponent,
});
