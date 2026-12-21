/**
 * The list column of WeldDesk's problems, laid out as WeldFlow's My reviews
 * (and WeldMail's inbox): the 53px toolbar with the view, the priority filter,
 * search and New problem, then the problems by the day they last changed.
 */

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
import { MemberAvatar } from '@/components/member-avatar';
import {
  ConversationDateHeader,
  ConversationListItem,
  getAvatarColor,
  groupByDate,
  todayDateLabel,
  type ConversationItem,
} from '@/components/shared/conversation-list';
import { getTranslations } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/provider';
import { DESK_PRIORITIES, type DeskPriority } from '@/hooks/queries/use-desk-queries';
import type { DeskWorkspaceMember } from '@/hooks/queries/use-desk-workspace-members';
import type { DeskProblem, DeskProblemStatus, DeskProblemView } from '@/hooks/queries/use-desk-problem-queries';

type Strings = ReturnType<typeof getTranslations<'deskProblems'>>;

export const PROBLEM_VIEWS: readonly DeskProblemView[] = ['open', 'known_errors', 'done', 'all'];

/** A priority to filter on, or the problems without one. */
export type PriorityFilter = DeskPriority | 'none';
/** The filter menu's order: most urgent first, then the problems without a priority. */
export const PRIORITY_FILTERS: readonly PriorityFilter[] = [...DESK_PRIORITIES, 'none'];

/** Each status in a label colour, as WeldMail colours its labels. */
export const STATUS_COLORS: Record<DeskProblemStatus, string> = {
  open: '#3B82F6',
  investigating: '#F59E0B',
  known_error: '#EF4444',
  resolved: '#22C55E',
  closed: '#6B7280',
};

export const PRIORITY_COLORS: Record<PriorityFilter, string> = {
  urgent: '#EF4444',
  high: '#F97316',
  medium: '#F59E0B',
  low: '#6B7280',
  none: '#D1D5DB',
};

export function viewLabel(view: DeskProblemView, t: Strings): string {
  return view === 'known_errors' ? t.list.tabs.knownErrors : t.list.tabs[view];
}

export function priorityLabel(priority: PriorityFilter, t: Strings): string {
  return t.priority[priority];
}

/** The problem's priority as a filter value. */
export const priorityOf = (problem: Pick<DeskProblem, 'priority'>): PriorityFilter => problem.priority ?? 'none';

interface People {
  member: (userId: string | null) => DeskWorkspaceMember | null;
  teamOf: (id: string | null) => string | null;
}

/** The person a row is from: whoever logged the problem, as WeldMail shows who sent the mail. */
export function authorName(problem: Pick<DeskProblem, 'createdById'>, { member }: Pick<People, 'member'>, t: Strings): string {
  return member(problem.createdById)?.name ?? t.detail.someone;
}

/** The owner's face before the date, as WeldMail shows a row's small indicators. */
function OwnerIndicator({ owner, t }: Readonly<{ owner: DeskWorkspaceMember; t: Strings }>) {
  const label = t.list.ownedBy.replace('{name}', owner.name);
  return (
    <span title={label} className="inline-flex">
      <MemberAvatar
        userId={owner.userId}
        name={owner.name}
        email={owner.email}
        className="size-4"
        fallbackClassName="text-white font-semibold text-[8px]"
        fallbackStyle={{ backgroundColor: getAvatarColor(owner.name) }}
        alt={label}
      />
    </span>
  );
}

export interface ProblemGroup {
  key: string;
  label: string;
  /** WeldMail leaves out the bar above today's rows. */
  hideHeader?: boolean;
  items: ConversationItem[];
}

/**
 * The rows by the day the problem last changed, in the server's order
 * (problems that still need work first). Each row is from whoever logged it,
 * with the title as its subject, the number, team and tickets as its preview,
 * the status and priority as labels and the owner's face before the date.
 */
export function problemGroups(problems: readonly DeskProblem[], { t, member, teamOf }: People & { t: Strings }): ProblemGroup[] {
  const items = problems.map<ConversationItem>((problem) => {
    const author = member(problem.createdById);
    const owner = member(problem.assigneeId);
    const status = t.status[problem.status];
    const labels = [status];
    const labelColors: Record<string, string> = { [status]: STATUS_COLORS[problem.status] };
    if (problem.priority) {
      const priority = t.priority[problem.priority];
      labels.push(priority);
      labelColors[priority] = PRIORITY_COLORS[problem.priority];
    }
    const details = [
      `#${problem.problemNumber}`,
      teamOf(problem.departmentId),
      t.list.ticketsOpen.replace('{open}', String(problem.openIncidentCount)).replace('{total}', String(problem.incidentCount)),
    ].filter(Boolean);
    return {
      id: problem.id,
      name: authorName(problem, { member }, t),
      email: author?.email ?? '',
      subject: problem.title,
      preview: details.join(' · '),
      date: new Date(problem.updatedAt),
      isRead: true,
      isStarred: false,
      hasAttachments: false,
      messageCount: 1,
      unreadCount: 0,
      labels,
      labelColors,
      indicators: owner ? <OwnerIndicator owner={owner} t={t} /> : undefined,
    };
  });
  const today = todayDateLabel();
  return Object.entries(groupByDate(items)).map(([label, groupItems]) => ({
    key: label,
    label,
    hideHeader: label === today,
    items: groupItems,
  }));
}

interface ListState {
  isLoading: boolean;
  isError: boolean;
  refetch: () => unknown;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  fetchNextPage: () => unknown;
}

interface ProblemListProps {
  view: DeskProblemView;
  onViewChange: (view: DeskProblemView) => void;
  priority: PriorityFilter | undefined;
  onPriorityChange: (priority: PriorityFilter | undefined) => void;
  /** The loaded problems of the view, before the priority filter: the filter menu's counts. */
  problems: readonly DeskProblem[];
  groups: ProblemGroup[];
  search: string;
  onSearchChange: (search: string) => void;
  state: ListState;
  empty: { title: string; description?: string };
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Leaves the New problem button out when undefined. */
  onCreate?: () => void;
}

export function ProblemList({
  view,
  onViewChange,
  priority,
  onPriorityChange,
  problems,
  groups,
  search,
  onSearchChange,
  state,
  empty,
  selectedId,
  onSelect,
  onCreate,
}: Readonly<ProblemListProps>) {
  const { t: i18n } = useI18n();
  const actions = i18n.common.actions;
  const t = getTranslations('deskProblems');
  const [searchOpen, setSearchOpen] = useState(search !== '');
  const searchInputRef = useRef<HTMLInputElement>(null);
  const wasOpen = useRef(searchOpen);

  // Focus the field when it opens, not when the page comes back with a search already in it.
  useEffect(() => {
    if (searchOpen && !wasOpen.current) searchInputRef.current?.focus();
    wasOpen.current = searchOpen;
  }, [searchOpen]);

  const counts = new Map<PriorityFilter, number>();
  for (const problem of problems) counts.set(priorityOf(problem), (counts.get(priorityOf(problem)) ?? 0) + 1);

  let body: ReactNode;
  if (state.isError) {
    body = (
      <div className="flex flex-col items-center justify-center py-20">
        <div className="mb-3 flex size-12 items-center justify-center rounded-full bg-red-100 dark:bg-red-950/40">
          <AlertTriangle className="size-5 text-red-500" aria-hidden />
        </div>
        <p className="mb-3 text-sm font-medium text-red-600">{t.list.loadError}</p>
        <Button type="button" variant="outline" size="sm" className="h-8 shadow-none" onClick={() => void state.refetch()}>
          {t.list.retry}
        </Button>
      </div>
    );
  } else if (state.isLoading) {
    body = (
      <div className="flex flex-col items-center justify-center py-20" role="status">
        <div className="size-5 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-muted-foreground" aria-hidden />
        <span className="sr-only">{i18n.common.labels.loading}</span>
      </div>
    );
  } else if (groups.length === 0) {
    body = (
      <div className="flex flex-col items-center justify-center px-6 py-20 text-center" data-testid="desk-problems-empty">
        <p className="text-sm text-muted-foreground">{empty.title}</p>
        {empty.description ? <p className="mt-1 text-xs text-muted-foreground">{empty.description}</p> : null}
      </div>
    );
  } else {
    body = (
      <div data-testid="desk-problems-list">
        {groups.map((group) => (
          // A group, not a section: a named section is a landmark, and a day of rows is not one.
          <div key={group.key} role="group" aria-label={group.label}>
            {group.hideHeader ? null : <ConversationDateHeader label={group.label} count={group.items.length} />}
            {group.items.map((candidate) => (
              <ConversationListItem
                key={candidate.id}
                item={candidate}
                isSelected={candidate.id === selectedId}
                onClick={() => onSelect(candidate.id)}
              />
            ))}
          </div>
        ))}
        {state.hasNextPage ? (
          <div className="flex justify-center py-4">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 shadow-none"
              onClick={() => void state.fetchNextPage()}
              disabled={state.isFetchingNextPage}
            >
              {t.list.loadMore}
            </Button>
          </div>
        ) : null}
      </div>
    );
  }

  // Open, the search takes the toolbar's width beside the New button.
  const createButtonWidth = onCreate ? 112 : 0;
  const searchWidth = searchOpen ? `calc(100% - ${createButtonWidth}px)` : '32px';
  return (
    <div className="flex h-full flex-col overflow-hidden bg-white dark:bg-background">
      <div className="flex h-[53px] flex-shrink-0 items-center justify-between gap-2 border-b border-border px-4">
        <div className="flex items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="outline" className="h-8 px-3 text-sm text-muted-foreground shadow-none" data-testid="desk-problems-view">
                {viewLabel(view, t)}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-48">
              <DropdownMenuRadioGroup value={view} onValueChange={(value) => onViewChange(value as DeskProblemView)}>
                {PROBLEM_VIEWS.map((candidate) => (
                  <DropdownMenuRadioItem key={candidate} value={candidate}>
                    {viewLabel(candidate, t)}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <FilterButton count={priority ? 1 : 0}>{actions.filter}</FilterButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
              <DropdownMenuRadioGroup
                value={priority ?? 'all'}
                onValueChange={(value) => onPriorityChange(value === 'all' ? undefined : (value as PriorityFilter))}
              >
                <DropdownMenuRadioItem value="all">
                  {t.list.allPriorities}
                  <span className="ml-auto text-xs tabular-nums text-muted-foreground">{problems.length}</span>
                </DropdownMenuRadioItem>
                {PRIORITY_FILTERS.map((candidate) => (
                  <DropdownMenuRadioItem key={candidate} value={candidate}>
                    <span className="size-2 flex-shrink-0 rounded-full" style={{ backgroundColor: PRIORITY_COLORS[candidate] }} aria-hidden />
                    <span className="truncate">{priorityLabel(candidate, t)}</span>
                    {counts.get(candidate) ? (
                      <span className="ml-auto text-xs tabular-nums text-muted-foreground">{counts.get(candidate)}</span>
                    ) : null}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <div className="flex flex-1 items-center justify-end gap-2">
          <div
            className="flex items-center overflow-hidden transition-[width] duration-200 ease-out"
            style={{ width: searchWidth }}
          >
            {searchOpen ? (
              <div className="relative w-full">
                <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <input
                  ref={searchInputRef}
                  type="search"
                  placeholder={t.list.searchPlaceholder}
                  aria-label={t.list.searchPlaceholder}
                  maxLength={200}
                  value={search}
                  onChange={(event) => onSearchChange(event.target.value)}
                  onBlur={() => !search && setSearchOpen(false)}
                  className="h-8 w-full rounded-md border border-border bg-background pl-8 pr-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  data-testid="desk-problems-search"
                />
              </div>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 w-8 flex-shrink-0 p-0 shadow-none"
                onClick={() => setSearchOpen(true)}
                aria-label={actions.search}
              >
                <Search className="size-4" aria-hidden />
              </Button>
            )}
          </div>
          {onCreate ? (
            <Button
              type="button"
              size="sm"
              className="h-8 flex-shrink-0 bg-primary text-primary-foreground hover:bg-primary/90"
              onClick={onCreate}
              data-testid="desk-problem-new"
            >
              {t.list.newProblem}
            </Button>
          ) : null}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-1 md:px-0">{body}</div>
    </div>
  );
}
