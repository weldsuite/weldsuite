import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbound/contact-detail/page';
import '@/lib/breadcrumbs/types';
import { BoundContactDetailSkeleton } from '@/app/weldbound/skeletons';

export const Route = createFileRoute('/weldbound/contacts/$personId')({
  staticData: { breadcrumb: { labelKey: 'contacts', href: '/weldbound/contacts' } },
  component: PageComponent,
  pendingComponent: BoundContactDetailSkeleton,
});
