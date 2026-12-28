
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { useWebhooks } from '@/hooks/queries/use-automation-queries';
import { WebhooksClient, type WebhookView } from './webhooks-client';

export default function WebhooksPage() {
  // The list filters and searches client-side, so load a full page up front.
  // Each row already carries its workflow's name.
  const { data: webhooksResult, isPending, isError, refetch } = useWebhooks({ limit: 100 });

  // An empty list would say that there is nothing; say that loading failed instead.
  if (isError && !webhooksResult) {
    return (
      <div className="p-4">
        <ErrorState onRetry={() => void refetch()} />
      </div>
    );
  }

  const webhooks = (webhooksResult?.data ?? []) as unknown as WebhookView[];

  return <WebhooksClient webhooks={webhooks} isLoading={isPending} />;
}
