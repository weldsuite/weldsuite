import { createFileRoute } from '@tanstack/react-router';
import '@/lib/breadcrumbs/types';
import PageComponent from '@/app/weldbooks/today/ahead/page';
import { WeldbooksColumnPageSkeleton } from '@/app/weldbooks/skeletons';

export const Route = createFileRoute('/weldbooks/today/ahead/')({
  staticData: { breadcrumb: { labelKey: 'booksLookAhead' } },
  component: PageComponent,
  pendingComponent: WeldbooksColumnPageSkeleton,
});
