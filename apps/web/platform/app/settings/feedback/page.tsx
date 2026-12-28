
import { useCallback, useEffect, useState } from 'react';
import { FeedbackClient, type FeatureRequestWithVote, type FeedbackStats } from './feedback-client';
import { useAppApiClient } from '@/lib/api/use-app-api';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { useI18n } from '@/lib/i18n/provider';
import { SettingsPreferencesSkeleton } from '@/app/settings/skeletons';

export default function FeedbackSettingsPage() {
  const { getClient } = useAppApiClient();
  const [requests, setRequests] = useState<FeatureRequestWithVote[]>([]);
  const [stats, setStats] = useState<FeedbackStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const { t } = useI18n();

  const loadData = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      const client = await getClient();
      const [requestsResult, statsResult] = await Promise.all([
        client.get<{ data?: FeatureRequestWithVote[] }>('/feature-requests?sortBy=votes'),
        client.get<{ data?: FeedbackStats }>('/feature-requests/stats'),
      ]);

      if (requestsResult.data) {
        setRequests(requestsResult.data);
      }
      if (statsResult.data) {
        setStats(statsResult.data);
      }
    } catch (error) {
      console.error('Failed to load feedback data:', error);
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [getClient]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  if (loading) {
    return <SettingsPreferencesSkeleton />;
  }

  if (failed) {
    return (
      <div className="max-w-4xl mx-auto space-y-8">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t.settings.feedback.title}</h1>
          <p className="text-muted-foreground">{t.settings.feedback.description}</p>
        </div>
        <ErrorState onRetry={() => void loadData()} />
      </div>
    );
  }

  return <FeedbackClient initialRequests={requests} initialStats={stats} />;
}
