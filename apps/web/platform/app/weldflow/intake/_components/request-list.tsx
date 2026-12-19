import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, Search } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@weldsuite/ui/components/dropdown-menu';
import { FilterButton } from '@weldsuite/ui/components/filter-button';
import type { FlowWorkspaceSettings, IntakeFunnel, ProjectRequest, ProjectRequestStatus } from '@weldsuite/app-api-client/domains/flow-portfolio';
import { PROJECT_REQUEST_STATUSES } from '@weldsuite/app-api-client/schemas/flow-portfolio';
import { ConversationDateHeader, ConversationListItem, type ConversationItem } from '@/components/shared/conversation-list';
import { useI18n } from '@/lib/i18n/provider';
import { intlLocaleOf } from '../../workload/capacity/_lib/capacity';
import { formatMoney, visibleRequests } from '../_lib/intake';
import { IntakePageMenu } from './intake-page-menu';
import { ModelSubmenu, useModelDraft } from './model-menu';

/** The status filter: the open requests (new, assessing, approved), or one status. */
export type StatusFilter = 'open' | ProjectRequestStatus;

/** Status chip colours, as WeldMail colours its labels. */
export const STATUS_COLORS: Record<ProjectRequestStatus, string> = {
  new: '#6B7280',
  assessing: '#3B82F6',
  approved: '#22C55E',
  rejected: '#EF4444',
  converted: '#8B5CF6',
};
const MUTED_COLOR = '#6B7280';

/** The score chip: green from 75, amber from 50, red below, grey while not every criterion is rated. */
function scoreColor(score: number | null): string {
  if (score === null) return MUTED_COLOR;
  if (score >= 75) return '#22C55E';
  if (score >= 50) return '#F59E0B';
  return '#EF4444';
}

export interface RequestGroup {
  status: ProjectRequestStatus;
  items: ConversationItem[];
}

type I18n = ReturnType<typeof useI18n>;

/** The requests the filter shows. */
export function filterRequests(requests: readonly ProjectRequest[], filter: StatusFilter): ProjectRequest[] {
  return filter === 'open' ? visibleRequests(requests, false) : requests.filter((request) => request.status === filter);
}

/** One group per status, in the order a request moves through them, each ranked by score as the API sends them. */
export function requestGroups(
  requests: readonly ProjectRequest[],
  nameOf: (id: string) => string,
  pictureOf: (id: string) => string | undefined,
  { t, language }: I18n,
): RequestGroup[] {
  const copy = t.flowPortfolio.intake;
  const locale = intlLocaleOf(language);
  return PROJECT_REQUEST_STATUSES.map((status) => ({
    status,
    items: requests
      .filter((request) => request.status === status)
      .map<ConversationItem>((request) => {
        // Chips, not the status line: that line is WeldMail's snooze line, with a clock.
        const score = request.score === null ? copy.table.unscored : `${copy.detail.score} ${Math.round(request.score)}`;
        const chips: Array<[string, string]> = [[score, scoreColor(request.score)]];
        if (request.estimatedCost !== null) chips.push([`${copy.detail.cost} ${formatMoney(request.estimatedCost, locale)}`, MUTED_COLOR]);
        if (request.estimatedValue !== null) chips.push([`${copy.detail.value} ${formatMoney(request.estimatedValue, locale)}`, MUTED_COLOR]);
        return {
          id: request.id,
          name: nameOf(request.requestedBy),
          avatarUrl: pictureOf(request.requestedBy),
          subject: request.title,
          preview: request.businessCase ?? '',
          date: new Date(request.submittedAt ?? request.createdAt),
          isRead: true,
          isStarred: false,
          hasAttachments: false,
          messageCount: 1,
          unreadCount: 0,
          labels: chips.map(([label]) => label),
          labelColors: Object.fromEntries(chips),
        };
      }),
  })).filter((group) => group.items.length > 0);
}

function matches(item: ConversationItem, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [item.name, item.subject, item.preview, ...item.labels].some((value) => value?.toLowerCase().includes(needle));
}

interface RequestListProps {
  filter: StatusFilter;
  onFilterChange: (filter: StatusFilter) => void;
  funnel: IntakeFunnel | undefined;
  groups: RequestGroup[];
  state: { isLoading: boolean; isError: boolean; refetch: () => unknown };
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** The workspace's scoring model, edited in the Filter menu's Scoring model submenu. */
  settings: FlowWorkspaceSettings | undefined;
  isSettingsError: boolean;
  onRetrySettings: () => void;
  /** `portfolio:manage`: the model, the board and the limit are editable. */
  canEditModel: boolean;
  nameOf: (id: string) => string;
  people: Array<{ value: string; label: string }>;
  onNewRequest: () => void;
}

/** The list column of Intake, in WeldMail's inbox layout: the toolbar, then the requests by status. */
export function RequestList({ filter, onFilterChange, funnel, groups, state, selectedId, onSelect, settings, isSettingsError, onRetrySettings, canEditModel, nameOf, people, onNewRequest }: Readonly<RequestListProps>) {
  const { t } = useI18n();
  const copy = t.flowPortfolio.intake;
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const draft = useModelDraft(settings);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus();
  }, [searchOpen]);

  const visible = groups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => matches(item, searchQuery)),
    }))
    .filter((group) => group.items.length > 0);
  const counts = funnel?.counts;
  const openCount = counts ? counts.new + counts.assessing + counts.approved : null;

  let body: ReactNode;
  if (state.isError) {
    body = (
      <div className="flex flex-col items-center justify-center py-20">
        <div className="mb-3 flex size-12 items-center justify-center rounded-full bg-red-100 dark:bg-red-950/40">
          <AlertTriangle className="size-5 text-red-500" aria-hidden />
        </div>
        <p className="mb-3 text-sm font-medium text-red-600">{t.flowPortfolio.common.loadFailed}</p>
        <Button type="button" variant="outline" size="sm" className="h-8 shadow-none" onClick={() => void state.refetch()}>
          {t.flowPortfolio.common.retry}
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
        <p className="text-sm text-muted-foreground">{filter === 'open' && !searchQuery ? copy.table.empty : copy.list.emptyFiltered}</p>
      </div>
    );
  } else {
    body = (
      <div>
        {visible.map((group) => (
          <section key={group.status} aria-label={copy.status[group.status]}>
            <ConversationDateHeader label={copy.status[group.status]} count={group.items.length} />
            {group.items.map((item) => (
              <ConversationListItem key={item.id} item={item} isSelected={item.id === selectedId} onClick={() => onSelect(item.id)} />
            ))}
          </section>
        ))}
        <p className="px-4 py-3 text-xs text-muted-foreground">{copy.table.footnote}</p>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-white dark:bg-background">
      <div className="flex h-[53px] flex-shrink-0 items-center justify-between gap-2 border-b border-border px-4">
        <div className="flex items-center gap-2">
          <IntakePageMenu current="requests" />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <FilterButton count={filter === 'open' ? 0 : 1}>{t.common.actions.filter}</FilterButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
              <DropdownMenuRadioGroup value={filter} onValueChange={(value) => onFilterChange(value as StatusFilter)}>
                <DropdownMenuRadioItem value="open">
                  {copy.list.open}
                  {openCount === null ? null : <span className="ml-auto text-xs tabular-nums text-muted-foreground">{openCount}</span>}
                </DropdownMenuRadioItem>
                {PROJECT_REQUEST_STATUSES.map((status) => (
                  <DropdownMenuRadioItem key={status} value={status}>
                    <span className="size-2 flex-shrink-0 rounded-full" style={{ backgroundColor: STATUS_COLORS[status] }} aria-hidden />
                    {copy.status[status]}
                    {counts?.[status] ? <span className="ml-auto text-xs tabular-nums text-muted-foreground">{counts[status]}</span> : null}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
              <ModelSubmenu settings={settings} isError={isSettingsError} onRetry={onRetrySettings} draft={draft} canEdit={canEditModel} nameOf={nameOf} people={people} />
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <div className="flex flex-1 items-center justify-end gap-2">
          <div className="flex items-center overflow-hidden transition-[width] duration-200 ease-out" style={{ width: searchOpen ? 'calc(100% - 108px)' : '32px' }}>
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
          <Button type="button" size="sm" className="h-8 flex-shrink-0 bg-primary text-primary-foreground hover:bg-primary/90" onClick={onNewRequest}>
            {copy.newRequest}
          </Button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-1 md:px-0">{body}</div>
    </div>
  );
}
