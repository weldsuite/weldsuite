import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldmail/analytics/page';
import { MailAnalyticsSkeleton } from '@/app/weldmail/skeletons';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/weldmail/analytics')({
  staticData: { breadcrumb: { labelKey: 'analytics' } },
  component: PageComponent,
  pendingComponent: MailAnalyticsSkeleton,
});
