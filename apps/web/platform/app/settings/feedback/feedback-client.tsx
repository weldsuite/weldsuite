
import * as React from 'react';
import { useState, useTransition } from 'react';
import { Loader2, Plus } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import { FeatureRequestCard } from '@/components/feedback/feature-request-card';
import { SubmitFeatureDialog } from '@/components/feedback/submit-feature-dialog';
import { useAppApiClient } from '@/lib/api/use-app-api';
import type { FeatureRequest, FeatureType } from '@/lib/db/schema/feature-requests';
import { useI18n } from '@/lib/i18n/provider';

export type FeatureRequestWithVote = FeatureRequest & { hasVoted: boolean };

export interface FeedbackStats {
  total: number;
  open: number;
  underReview: number;
  planned: number;
  inProgress: number;
  completed: number;
  declined: number;
  features: number;
  bugs: number;
  improvements: number;
}

interface FeedbackClientProps {
  initialRequests: FeatureRequestWithVote[];
  initialStats: FeedbackStats | null;
}

export function FeedbackClient({ initialRequests, initialStats }: Readonly<FeedbackClientProps>) {
  const { t } = useI18n();
  const ts = t.settings.feedback;
  const [requests, setRequests] = useState(initialRequests);
  const [filter, setFilter] = useState<'all' | FeatureType>('all');
  const [sortBy, setSortBy] = useState<'votes' | 'newest' | 'oldest'>('votes');
  const [submitDialogOpen, setSubmitDialogOpen] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [isPending, startTransition] = useTransition();
  const { getClient } = useAppApiClient();

  const stats = initialStats;

  const fetchRequests = async (params: { type?: string; sortBy: string }) => {
    const client = await getClient();
    const queryParams = new URLSearchParams();
    if (params.type) queryParams.set('type', params.type);
    if (params.sortBy) queryParams.set('sortBy', params.sortBy);
    const query = queryParams.toString() ? `?${queryParams.toString()}` : '';
    return client.get<{ data?: FeatureRequestWithVote[] }>(`/feature-requests${query}`);
  };

  const loadRequests = (type: 'all' | FeatureType, sort: string) => {
    startTransition(async () => {
      try {
        const result = await fetchRequests({ type: type === 'all' ? undefined : type, sortBy: sort });
        setLoadFailed(false);
        if (result.data) {
          setRequests(result.data);
        }
      } catch {
        // The list on screen belongs to the previous filter: say so instead of showing it.
        setLoadFailed(true);
      }
    });
  };

  const refreshRequests = () => loadRequests(filter, sortBy);

  const handleFilterChange = (value: string) => {
    setFilter(value as 'all' | FeatureType);
    loadRequests(value as 'all' | FeatureType, sortBy);
  };

  const handleSortChange = (value: string) => {
    setSortBy(value as 'votes' | 'newest' | 'oldest');
    loadRequests(filter, value);
  };

  const handleVoteUpdate = (updatedRequest: FeatureRequestWithVote) => {
    setRequests(prev =>
      prev.map(r => (r.id === updatedRequest.id ? updatedRequest : r))
    );
  };

  const handleSubmitSuccess = () => {
    refreshRequests();
  };

  let requestList: React.ReactNode;
  if (isPending) {
    requestList = (
      <div className="flex items-center justify-center gap-2 py-8">
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        <span className="text-sm text-muted-foreground">{ts.loading}</span>
      </div>
    );
  } else if (loadFailed) {
    requestList = <ErrorState onRetry={refreshRequests} />;
  } else if (requests.length === 0) {
    requestList = (
      <div className="flex h-24 items-center justify-center rounded-lg border text-sm text-muted-foreground">
        {ts.noRequests}
      </div>
    );
  } else {
    requestList = requests.map(request => (
      <FeatureRequestCard
        key={request.id}
        request={request}
        onVoteUpdate={handleVoteUpdate}
      />
    ));
  }

  return (
    <div className="max-w-4xl mx-auto space-y-8">
      {/* Page Header */}
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{ts.title}</h1>
        <p className="text-muted-foreground">{ts.description}</p>
      </div>

      {/* Stats */}
      {stats && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="px-4 py-3 rounded-lg border bg-card">
            <p className="text-xl font-semibold">{stats.total}</p>
            <p className="text-sm font-medium text-muted-foreground mt-1">{ts.total}</p>
          </div>
          <div className="px-4 py-3 rounded-lg border bg-card">
            <p className="text-xl font-semibold">{stats.open}</p>
            <p className="text-sm font-medium text-muted-foreground mt-1">{ts.open}</p>
          </div>
          <div className="px-4 py-3 rounded-lg border bg-card">
            <p className="text-xl font-semibold">{stats.planned}</p>
            <p className="text-sm font-medium text-muted-foreground mt-1">{ts.planned}</p>
          </div>
          <div className="px-4 py-3 rounded-lg border bg-card">
            <p className="text-xl font-semibold">{stats.completed}</p>
            <p className="text-sm font-medium text-muted-foreground mt-1">{ts.completed}</p>
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-lg border">
          <Button
            variant="ghost"
            onClick={() => handleFilterChange('all')}
            className={`px-4 py-2 text-sm font-medium transition-colors rounded-r-none ${
              filter === 'all'
                ? 'bg-foreground text-background'
                : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
            } rounded-l-lg`}
          >
            {ts.all}
          </Button>
          <Button
            variant="ghost"
            onClick={() => handleFilterChange('feature')}
            className={`px-4 py-2 text-sm font-medium transition-colors border-l rounded-none ${
              filter === 'feature'
                ? 'bg-foreground text-background'
                : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
            }`}
          >
            {ts.features}
          </Button>
          <Button
            variant="ghost"
            onClick={() => handleFilterChange('bug')}
            className={`px-4 py-2 text-sm font-medium transition-colors border-l rounded-none ${
              filter === 'bug'
                ? 'bg-foreground text-background'
                : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
            }`}
          >
            {ts.bugs}
          </Button>
          <Button
            variant="ghost"
            onClick={() => handleFilterChange('improvement')}
            className={`px-4 py-2 text-sm font-medium transition-colors border-l rounded-l-none ${
              filter === 'improvement'
                ? 'bg-foreground text-background'
                : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
            } rounded-r-lg`}
          >
            {ts.improvements}
          </Button>
        </div>

        <div className="flex items-center gap-2">
        <Select value={sortBy} onValueChange={handleSortChange}>
          <SelectTrigger className="w-[140px] focus:ring-0 focus:ring-offset-0 focus:outline-none focus-visible:ring-0 focus-visible:ring-offset-0 focus:border-input focus-visible:border-input">
            <SelectValue placeholder={ts.sortBy} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="votes">{ts.mostVoted}</SelectItem>
            <SelectItem value="newest">{ts.newest}</SelectItem>
            <SelectItem value="oldest">{ts.oldest}</SelectItem>
          </SelectContent>
        </Select>
        <Button size="sm" onClick={() => setSubmitDialogOpen(true)}>
          <Plus />
          {ts.submitIdea}
        </Button>
        </div>
      </div>

      {/* Request List */}
      <div className="space-y-3">
        {requestList}
      </div>

      {/* Submit Dialog */}
      <SubmitFeatureDialog
        open={submitDialogOpen}
        onOpenChange={setSubmitDialogOpen}
        onSuccess={handleSubmitSuccess}
      />
    </div>
  );
}
