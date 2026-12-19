import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldconnect/webhooks/[id]/page';
import { ConnectWebhookDetailSkeleton } from '@/app/weldconnect/skeletons';

export const Route = createFileRoute('/weldconnect/webhooks/$id/')({
  component: PageComponent,
  pendingComponent: ConnectWebhookDetailSkeleton,
});
