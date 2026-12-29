
import { Webhook } from 'lucide-react';
import { useParams } from '@/lib/router';
import { RecordLoadError } from '@/components/shared/record-load-error';
import { ConnectWebhookDetailSkeleton } from '@/app/weldconnect/skeletons';
import { useI18n } from '@/lib/i18n/provider';
import { useWebhook, useWebhookEvents } from '@/hooks/queries/use-automation-queries';
import { WebhookDetailClient, type WebhookDetail, type WebhookEvent } from './webhook-detail-client';

export default function WebhookDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { t } = useI18n();

  const { data: webhookResult, isLoading: isWebhookLoading, error, refetch } = useWebhook(id);
  const { data: eventsResult, isLoading: isEventsLoading } = useWebhookEvents(id);

  if (isWebhookLoading || isEventsLoading) {
    return <ConnectWebhookDetailSkeleton />;
  }

  const webhook = webhookResult?.data;
  const events = eventsResult?.data ?? [];

  if (!webhook) {
    return (
      <RecordLoadError
        error={error}
        icon={Webhook}
        notFound={t.weldconnect.webhookDetail.notFound}
        backHref="/weldconnect/webhooks"
        backLabel={t.weldconnect.webhookDetail.back}
        onRetry={() => void refetch()}
      />
    );
  }

  // Each event is a workflow run this webhook started (its id is the run's id).
  const mappedEvents: WebhookEvent[] = events.map((e) => ({
    id: e.id,
    status: e.status,
    createdAt: e.timestamp,
    executionId: e.executionId ?? e.id,
    error: e.error ?? null,
  }));

  return (
    <WebhookDetailClient
      webhook={webhook as unknown as WebhookDetail}
      initialEvents={mappedEvents}
    />
  );
}
