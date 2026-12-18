import { useMemo, useState } from 'react';
import { useAuth } from '@/lib/auth';
import { Button } from '@weldsuite/ui/components/button';
import type { ReviewItem, ReviewType, SentReview } from '@weldsuite/app-api-client/domains/flow-approvals';
import { InboxEmptyPane } from '@/app/weldflow/components/inbox-parts';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n/provider';
import { useMyReviews, useReviewsDone, useReviewsSent } from '@/hooks/queries/use-flow-approvals-queries';
import { useMemberNames } from '@/app/weldflow/_approvals/use-member-names';
import { DelegationDialog } from './_components/delegation-dialog';
import { ReviewDetail } from './_components/review-detail';
import { ReviewList, doneGroups, mineGroups, sentGroups, sentRowId, type ReviewView } from './_components/review-list';

/** A request the caller sent, in the shape the reading pane shows (read only: their approvers answer it). */
function sentAsReview(item: SentReview, requestedBy: string | null): ReviewItem {
  return {
    id: sentRowId(item),
    source: 'approval',
    type: item.type,
    subjectId: item.subjectId,
    projectId: item.projectId,
    projectName: item.projectName,
    code: item.code,
    title: item.title,
    summary: null,
    requestedBy,
    requestedAt: item.requestedAt,
    dueAt: item.dueAt,
    bucket: 'later',
    decision: 'pending',
    note: null,
    decidedAt: null,
    step: 1,
    roleLabel: null,
    rule: null,
    viaDelegation: false,
    delegatedFrom: null,
    actionable: true,
    approvers: item.approvers,
    impacts: [],
    links: [],
  };
}

/** My reviews, laid out as WeldMail's inbox: the list on the left, the selected review in the reading pane. */
export default function MyReviewsPage() {
  const i18n = useI18n();
  const { t } = i18n;
  const copy = t.flowApprovals.reviews;
  const { userId } = useAuth();
  const { members, nameOf } = useMemberNames();
  const [view, setView] = useState<ReviewView>('mine');
  const [type, setType] = useState<ReviewType | undefined>(undefined);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [delegating, setDelegating] = useState(false);

  const mine = useMyReviews(type ? { type } : {});
  const sent = useReviewsSent(type ? { type } : {}, view === 'sent');
  const done = useReviewsDone(type ? { type } : {}, view === 'done');

  const reviews = mine.data;
  const doneItems = useMemo(() => done.data?.pages.flatMap((page) => page.data) ?? [], [done.data]);
  const sentItems = useMemo(() => sent.data?.pages.flatMap((page) => page.data) ?? [], [sent.data]);

  const groups = {
    mine: () => mineGroups(reviews, nameOf, i18n),
    sent: () => sentGroups(sentItems, nameOf, i18n),
    done: () => doneGroups(doneItems, nameOf, i18n),
  }[view]();

  const selected = useMemo<ReviewItem | null>(() => {
    if (!selectedId) return null;
    if (view === 'mine') {
      const open = [...(reviews?.groups.overdue ?? []), ...(reviews?.groups.this_week ?? []), ...(reviews?.groups.later ?? [])];
      return open.find((review) => review.id === selectedId) ?? null;
    }
    if (view === 'done') return doneItems.find((review) => review.id === selectedId) ?? null;
    const item = sentItems.find((candidate) => sentRowId(candidate) === selectedId);
    return item ? sentAsReview(item, userId ?? null) : null;
  }, [selectedId, view, reviews, doneItems, sentItems, userId]);

  const emptyMessage = {
    mine: type ? copy.emptyFiltered : copy.empty,
    sent: copy.emptySent,
    done: copy.emptyDone,
  }[view];
  const paged = { mine: null, sent, done }[view];
  const active = { mine, sent, done }[view];

  return (
    <div className="-mx-3 -mt-3 flex min-h-0 flex-1 flex-col overflow-hidden bg-white dark:bg-background md:-mx-4 md:-mt-4" data-testid="my-reviews">
      <h1 className="sr-only">{t.flowApprovals.title}</h1>
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div
          className={cn(
            'w-full flex-shrink-0 overflow-hidden border-gray-200 dark:border-border md:block md:w-[420px] md:border-r',
            selected ? 'hidden' : 'block',
          )}
        >
          <ReviewList
            view={view}
            onViewChange={(next) => {
              setView(next);
              setSelectedId(null);
            }}
            type={type}
            onTypeChange={setType}
            counts={view === 'mine' ? reviews?.counts : undefined}
            groups={groups}
            state={active}
            emptyMessage={emptyMessage}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onDelegate={() => setDelegating(true)}
            footer={
              paged?.hasNextPage ? (
                <div className="flex justify-center p-3">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 shadow-none"
                    disabled={paged.isFetchingNextPage}
                    onClick={() => void paged.fetchNextPage()}
                  >
                    {t.flowApprovals.common.loadMore}
                  </Button>
                </div>
              ) : null
            }
          />
        </div>
        <div className={cn('flex-1 overflow-hidden bg-white dark:bg-background md:block', selected ? 'block' : 'hidden')}>
          {selected ? (
            <ReviewDetail review={selected} nameOf={nameOf} readOnly={view !== 'mine'} onClose={() => setSelectedId(null)} />
          ) : (
            <InboxEmptyPane title={copy.selectReviewTitle} description={copy.selectReview} />
          )}
        </div>
      </div>

      <DelegationDialog open={delegating} onOpenChange={setDelegating} members={members} currentUserId={userId} nameOf={nameOf} />
    </div>
  );
}
