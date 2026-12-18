import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, Search } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { FilterButton } from '@weldsuite/ui/components/filter-button';
import type {
  ApprovalDecisionValue,
  MyReviews,
  ReviewBucketValue,
  ReviewItem,
  ReviewType,
  SentReview,
} from '@weldsuite/app-api-client/domains/flow-approvals';
import { ConversationDateHeader, ConversationListItem, groupByDate, type ConversationItem } from '@/components/shared/conversation-list';
import { useI18n } from '@/lib/i18n/provider';
import { formatDate } from '@/app/weldflow/_approvals/format';

export type ReviewView = 'mine' | 'sent' | 'done';
export const REVIEW_VIEWS: readonly ReviewView[] = ['mine', 'sent', 'done'];
export const REVIEW_TYPES: readonly ReviewType[] = [
  'change_request',
  'risk_acceptance',
  'decision',
  'deliverable',
  'gate',
  'project_request',
  'project_close',
  'timesheet',
];
const BUCKETS: readonly ReviewBucketValue[] = ['overdue', 'this_week', 'later'];

/** Label chip colours, as WeldMail colours its labels. */
export const TYPE_COLORS: Record<ReviewType, string> = {
  change_request: '#3B82F6',
  risk_acceptance: '#F97316',
  decision: '#8B5CF6',
  deliverable: '#10B981',
  gate: '#06B6D4',
  project_request: '#6366F1',
  project_close: '#64748B',
  timesheet: '#EAB308',
};
const DECISION_COLORS: Record<ApprovalDecisionValue, string> = {
  pending: '#6B7280',
  approved: '#22C55E',
  approved_with_conditions: '#F59E0B',
  rejected: '#EF4444',
  info_requested: '#3B82F6',
};
const PROJECT_COLOR = '#6B7280';

export interface ReviewGroup {
  key: string;
  label: string;
  /** WeldMail leaves out the bar above today's rows. */
  hideHeader?: boolean;
  items: ConversationItem[];
}

type NameOf = (userId: string | null | undefined) => string;
type I18n = ReturnType<typeof useI18n>;

function chips(entries: Array<[string | null | undefined, string]>): Pick<ConversationItem, 'labels' | 'labelColors'> {
  const present = entries.filter((entry): entry is [string, string] => Boolean(entry[0]));
  return { labels: present.map(([label]) => label), labelColors: Object.fromEntries(present) };
}

function baseRow(review: ReviewItem, date: string, nameOf: NameOf, { t, language, format }: I18n): ConversationItem {
  const copy = t.flowApprovals.reviews;
  const status = [
    review.dueAt ? format(copy.dueOn, { date: formatDate(review.dueAt, language) }) : null,
    review.viaDelegation && review.delegatedFrom ? format(copy.viaDelegation, { name: nameOf(review.delegatedFrom) }) : null,
  ].filter(Boolean);
  return {
    id: review.id,
    name: nameOf(review.requestedBy),
    subject: review.title,
    preview: review.summary ?? review.projectName ?? '',
    date: new Date(date),
    isRead: true,
    isStarred: false,
    hasAttachments: false,
    messageCount: 1,
    unreadCount: 0,
    statusLabel: status.length > 0 ? status.join(' · ') : undefined,
    ...chips([
      [copy.types[review.type], TYPE_COLORS[review.type]],
      [review.projectName, PROJECT_COLOR],
    ]),
  };
}

/** To review: the three groups by due date. A review the caller can answer now is unread (bold, with the dot). */
export function mineGroups(reviews: MyReviews | undefined, nameOf: NameOf, i18n: I18n): ReviewGroup[] {
  if (!reviews) return [];
  const copy = i18n.t.flowApprovals.reviews;
  return BUCKETS.filter((bucket) => reviews.groups[bucket].length > 0).map((bucket) => ({
    key: bucket,
    label: copy.buckets[bucket],
    items: reviews.groups[bucket].map((review) => {
      const waiting = review.decision === 'pending' && review.actionable;
      const row = baseRow(review, review.requestedAt, nameOf, i18n);
      return {
        ...row,
        isRead: !waiting,
        unreadCount: waiting ? 1 : 0,
        isImportant: bucket === 'overdue',
        importantLabel: copy.buckets.overdue,
        statusLabel: review.actionable ? row.statusLabel : [row.statusLabel, copy.waitingForStep].filter(Boolean).join(' · '),
      };
    }),
  }));
}

/** Done: by the day it was answered, with the answer as the first chip. */
export function doneGroups(items: ReviewItem[], nameOf: NameOf, i18n: I18n): ReviewGroup[] {
  const copy = i18n.t.flowApprovals.reviews;
  const rows = items.map((review) => {
    const row = baseRow(review, review.decidedAt ?? review.requestedAt, nameOf, i18n);
    return {
      ...row,
      statusLabel: undefined,
      ...chips([
        [copy.decision[review.decision], DECISION_COLORS[review.decision]],
        [copy.types[review.type], TYPE_COLORS[review.type]],
        [review.projectName, PROJECT_COLOR],
      ]),
    };
  });
  return dateGroups(rows);
}

export function sentRowId(item: Pick<SentReview, 'type' | 'subjectId'>): string {
  return `sent:${item.type}:${item.subjectId}`;
}

/** Sent by me: by the day it was asked, named after the people who answer it. */
export function sentGroups(items: SentReview[], nameOf: NameOf, { t, language, format }: I18n): ReviewGroup[] {
  const copy = t.flowApprovals.reviews;
  const rows = items.map<ConversationItem>((item) => ({
    id: sentRowId(item),
    name: item.approvers.map((approver) => nameOf(approver.approverId)).join(', '),
    subject: item.title,
    preview: item.projectName ?? '',
    date: new Date(item.requestedAt),
    isRead: true,
    isStarred: false,
    hasAttachments: false,
    messageCount: item.approvers.length,
    unreadCount: 0,
    statusLabel: item.dueAt ? format(copy.dueOn, { date: formatDate(item.dueAt, language) }) : undefined,
    ...chips([
      [copy.outcome[item.outcome], DECISION_COLORS[item.outcome]],
      [copy.types[item.type], TYPE_COLORS[item.type]],
    ]),
  }));
  return dateGroups(rows);
}

function dateGroups(rows: ConversationItem[]): ReviewGroup[] {
  return Object.entries(groupByDate(rows)).map(([label, items]) => ({ key: label, label, hideHeader: label === 'Today', items }));
}

interface ListState {
  isLoading: boolean;
  isError: boolean;
  refetch: () => unknown;
}

interface ReviewListProps {
  view: ReviewView;
  onViewChange: (view: ReviewView) => void;
  type: ReviewType | undefined;
  onTypeChange: (type: ReviewType | undefined) => void;
  /** Open reviews per type (To review only), shown in the filter menu. */
  counts?: Record<string, number>;
  groups: ReviewGroup[];
  state: ListState;
  emptyMessage: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onDelegate: () => void;
  footer?: ReactNode;
}

function matches(item: ConversationItem, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [item.name, item.subject, item.preview, ...item.labels].some((value) => value?.toLowerCase().includes(needle));
}

/** The list column of My reviews, in WeldMail's inbox layout: the toolbar, then the rows by group. */
export function ReviewList({
  view,
  onViewChange,
  type,
  onTypeChange,
  counts,
  groups,
  state,
  emptyMessage,
  selectedId,
  onSelect,
  onDelegate,
  footer,
}: Readonly<ReviewListProps>) {
  const { t } = useI18n();
  const copy = t.flowApprovals.reviews;
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus();
  }, [searchOpen]);

  const visible = groups
    .map((group) => ({ ...group, items: group.items.filter((item) => matches(item, searchQuery)) }))
    .filter((group) => group.items.length > 0);
  const total = counts ? Object.values(counts).reduce((sum, count) => sum + count, 0) : null;

  let body: ReactNode;
  if (state.isError) {
    body = (
      <div className="flex flex-col items-center justify-center py-20">
        <div className="mb-3 flex size-12 items-center justify-center rounded-full bg-red-100 dark:bg-red-950/40">
          <AlertTriangle className="size-5 text-red-500" aria-hidden />
        </div>
        <p className="mb-3 text-sm font-medium text-red-600">{t.flowApprovals.common.loadFailed}</p>
        <Button type="button" variant="outline" size="sm" className="h-8 shadow-none" onClick={() => void state.refetch()}>
          {t.flowApprovals.common.retry}
        </Button>
      </div>
    );
  } else if (state.isLoading) {
    body = (
      <div className="flex flex-col items-center justify-center py-20" role="status">
        <div className="size-5 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-muted-foreground" />
      </div>
    );
  } else if (visible.length === 0) {
    body = (
      <div className="flex flex-col items-center justify-center px-6 py-20 text-center">
        <p className="text-sm text-muted-foreground">{emptyMessage}</p>
      </div>
    );
  } else {
    body = (
      <div>
        {visible.map((group) => (
          <section key={group.key} aria-label={group.label}>
            {group.hideHeader ? null : <ConversationDateHeader label={group.label} count={group.items.length} />}
            {group.items.map((item) => (
              <ConversationListItem key={item.id} item={item} isSelected={item.id === selectedId} onClick={() => onSelect(item.id)} />
            ))}
          </section>
        ))}
        {footer}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-white dark:bg-background">
      <div className="flex h-[53px] flex-shrink-0 items-center justify-between gap-2 border-b border-border px-4">
        <div className="flex items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="outline" className="h-8 px-3 text-sm text-muted-foreground shadow-none">
                {copy.views[view]}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-48">
              <DropdownMenuRadioGroup value={view} onValueChange={(value) => onViewChange(value as ReviewView)}>
                {REVIEW_VIEWS.map((candidate) => (
                  <DropdownMenuRadioItem key={candidate} value={candidate}>
                    {copy.views[candidate]}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <FilterButton count={type ? 1 : 0}>{t.common.actions.filter}</FilterButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
              <DropdownMenuRadioGroup value={type ?? 'all'} onValueChange={(value) => onTypeChange(value === 'all' ? undefined : (value as ReviewType))}>
                <DropdownMenuRadioItem value="all">
                  {copy.all}
                  {total === null ? null : <span className="ml-auto text-xs tabular-nums text-muted-foreground">{total}</span>}
                </DropdownMenuRadioItem>
                {REVIEW_TYPES.map((candidate) => (
                  <DropdownMenuRadioItem key={candidate} value={candidate}>
                    <span className="size-2 flex-shrink-0 rounded-full" style={{ backgroundColor: TYPE_COLORS[candidate] }} aria-hidden />
                    {copy.types[candidate]}
                    {counts?.[candidate] ? <span className="ml-auto text-xs tabular-nums text-muted-foreground">{counts[candidate]}</span> : null}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <div className="flex flex-1 items-center justify-end gap-2">
          <div
            className="flex items-center overflow-hidden transition-[width] duration-200 ease-out"
            style={{ width: searchOpen ? 'calc(100% - 96px)' : '32px' }}
          >
            {searchOpen ? (
              <div className="relative w-full">
                <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <input
                  ref={searchInputRef}
                  type="text"
                  placeholder={t.common.actions.search}
                  aria-label={t.common.actions.search}
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  onBlur={() => !searchQuery && setSearchOpen(false)}
                  className="h-8 w-full rounded-md border border-border bg-background pl-8 pr-3 text-sm focus:outline-none"
                />
              </div>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 w-8 flex-shrink-0 p-0 shadow-none"
                onClick={() => setSearchOpen(true)}
                aria-label={t.common.actions.search}
              >
                <Search className="size-4" aria-hidden />
              </Button>
            )}
          </div>
          <Button type="button" size="sm" className="h-8 flex-shrink-0 bg-primary text-primary-foreground hover:bg-primary/90" onClick={onDelegate}>
            {copy.delegate}
          </Button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-1 md:px-0">{body}</div>
    </div>
  );
}
