import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpass/passwords/health/page';
import '@/lib/breadcrumbs/types';
import { PassListSkeleton } from '@/app/weldpass/skeletons';

/**
 * `?item=<itemId>` opens a flagged item on the report itself, so working
 * through the list never leaves it, and a reload keeps the item open.
 */
export const Route = createFileRoute('/weldpass/health/')({
  staticData: { breadcrumb: { labelKey: 'passwordHealth' } },
  validateSearch: (search: Record<string, unknown>): { item?: string } => ({
    item: typeof search.item === 'string' && search.item ? search.item : undefined,
  }),
  component: PageComponent,
  pendingComponent: PassListSkeleton,
});
