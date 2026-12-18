import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldreach/inbox/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/preview/weldreach/inbox/')({
  staticData: { breadcrumb: { labelKey: 'inbox' } },
  validateSearch: (search: Record<string, unknown>): { thread?: string } => ({
    thread:
      typeof search.thread === 'string' || typeof search.thread === 'number'
        ? String(search.thread)
        : undefined,
  }),
  component: PageComponent,
});
