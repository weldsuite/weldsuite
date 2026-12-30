import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldmail/subscriptions/page';
import { MailSubscriptionsSkeleton } from '@/app/weldmail/skeletons';

export const Route = createFileRoute('/weldmail/subscriptions/')({
  staticData: { breadcrumb: { labelKey: 'mailSubscriptions' } },
  component: PageComponent,
  pendingComponent: MailSubscriptionsSkeleton,
});
