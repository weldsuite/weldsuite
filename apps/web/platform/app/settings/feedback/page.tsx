
import { useEffect, useState } from 'react';
import { FeedbackClient, type FeatureRequestWithVote, type FeedbackStats } from './feedback-client';
import { useAppApiClient } from '@/lib/api/use-app-api';
import { SettingsPreferencesSkeleton } from '@/app/settings/skeletons';

export default function FeedbackSettingsPage() {
  const { getClient } = useAppApiClient();
  const [requests, setRequests] = useState<FeatureRequestWithVote[]>([]);
  const [stats, setStats] = useState<FeedbackStats | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function loadData() {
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
      } finally {
        setLoading(false);
      }
    }

    void loadData();
  }, [getClient]);

  if (loading) {
    return <SettingsPreferencesSkeleton />;
  }

  return <FeedbackClient initialRequests={requests} initialStats={stats} />;
}
