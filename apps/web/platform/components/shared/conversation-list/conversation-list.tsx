
import React, { useLayoutEffect, useRef, useState } from 'react';
import { useTranslations } from '@weldsuite/i18n/client';
import { Link } from '@/lib/router';
import { AlertTriangle, ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { cn } from '@/lib/utils';
import { ListSkeleton, ScreenSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import type { ConversationListProps } from './types';
import { groupByDate, todayDateLabel } from './utils';
import { ConversationListItem } from './conversation-list-item';
import { ConversationListActionButton, ConversationListHeader } from './conversation-list-header';

/** The bar above a day's rows ("Yesterday 3"); the list leaves it out for Today. */
export function ConversationDateHeader({ label, count }: Readonly<{ label: string; count: number }>) {
  const t = useTranslations();
  return (
    <div className="relative -mt-px flex items-center gap-2 px-3 md:px-4 h-8 bg-background border-t border-b border-border/70">
      <div className="absolute inset-0 bg-muted/50 pointer-events-none" />
      <span className="relative text-xs font-medium text-muted-foreground">{label}</span>
      {/* Styled like the message count beside a sender in the list. */}
      <span
        role="img"
        aria-label={t('sweep.shared.conversationCount', { count })}
        className="relative h-[16px] min-w-[16px] flex items-center justify-center rounded-full border border-gray-200 dark:border-border px-[4px] text-[10.5px] leading-none font-medium tabular-nums text-muted-foreground flex-shrink-0 select-none"
      >
        {count}
      </span>
    </div>
  );
}

export function ConversationList({
  items,
  selectedId,
  getItemUrl,
  onItemClick,
  filterContent,
  actionLabel,
  onAction,
  action,
  searchPlaceholder,
  isPinned,
  onToggleStar,
  contextMenuItems,
  onLabelDrop,
  error,
  errorTitle,
  onRetry,
  currentPage = 1,
  totalPages = 1,
  totalCount = 0,
  pageSize = 25,
  getPageUrl,
  emptyMessage,
  isLoading,
  footer,
  header,
  onSearchChange,
  searchValue,
  startAtSelected = false,
  hideUnreadCount,
  hideUnreadDot,
  avatarInitials,
  subjectLines,
}: Readonly<ConversationListProps>) {
  const t = useTranslations();
  const resolvedEmptyMessage = emptyMessage ?? t('sweep.shared.noConversationsFound');
  const [ownSearch, setOwnSearch] = useState('');
  const searchQuery = searchValue ?? ownSearch;
  const scrollRef = useRef<HTMLDivElement>(null);
  const placedRef = useRef(!startAtSelected);

  // Filter items by search (unless the caller runs the search itself)
  const filteredItems = items.filter((item) => {
    if (!searchQuery || onSearchChange) return true;
    const query = searchQuery.toLowerCase();
    return (
      item.name?.toLowerCase().includes(query) ||
      item.email?.toLowerCase().includes(query) ||
      item.subject?.toLowerCase().includes(query) ||
      item.preview?.toLowerCase().includes(query)
    );
  });

  // Sort: pinned first
  const sortedItems = isPinned
    ? [...filteredItems].sort((a, b) => {
        const aP = isPinned(a.id) ? 1 : 0;
        const bP = isPinned(b.id) ? 1 : 0;
        return bP - aP;
      })
    : filteredItems;

  const grouped = groupByDate(sortedItems);
  const isEmpty = sortedItems.length === 0;

  // Once, with the first rows: after that the scroll is the reader's.
  useLayoutEffect(() => {
    const box = scrollRef.current;
    if (placedRef.current || isEmpty || !box) return;
    placedRef.current = true;
    const row = box.querySelector('[aria-current="true"]');
    if (!row) return;
    const rowRect = row.getBoundingClientRect();
    const boxRect = box.getBoundingClientRect();
    if (rowRect.top >= boxRect.top && rowRect.bottom <= boxRect.bottom) return;
    box.scrollTop += rowRect.top - boxRect.top - (boxRect.height - rowRect.height) / 2;
  }, [isEmpty]);

  let listContent: React.ReactNode;
  if (error) {
    listContent = (
      <div className="flex flex-col items-center justify-center py-20">
        <div className="w-12 h-12 rounded-full bg-red-100 flex items-center justify-center mb-3">
          <AlertTriangle className="h-5 w-5 text-red-500" />
        </div>
        <p className="text-sm font-medium text-red-600 mb-1">{errorTitle ?? t('sweep.shared.failedToLoadMessages')}</p>
        <p className="text-xs text-gray-500 dark:text-muted-foreground max-w-xs text-center">{error}</p>
        {onRetry && (
          <Button variant="outline" size="sm" className="mt-4" onClick={onRetry}>
            {t('common.actions.retry')}
          </Button>
        )}
      </div>
    );
  } else if (isLoading && isEmpty) {
    listContent = (
      <ScreenSkeleton>
        <ListSkeleton rows={10} />
      </ScreenSkeleton>
    );
  } else if (isEmpty) {
    listContent = (
      <div className="flex flex-col items-center justify-center py-20">
        <p className="text-sm text-gray-500 dark:text-muted-foreground">{resolvedEmptyMessage}</p>
      </div>
    );
  } else {
    listContent = (
      <div>
        {Object.entries(grouped).map(([dateLabel, group]) => (
          <div key={dateLabel}>
            {dateLabel !== todayDateLabel() && <ConversationDateHeader label={dateLabel} count={group.length} />}
            {group.map((item) => (
              <ConversationListItem
                key={item.id}
                item={item}
                href={getItemUrl(item)}
                isSelected={selectedId === item.id}
                isPinned={isPinned?.(item.id)}
                onClick={onItemClick ? () => onItemClick(item) : undefined}
                onToggleStar={onToggleStar ? () => onToggleStar(item.id) : undefined}
                contextMenuContent={contextMenuItems?.(item)}
                onLabelDrop={onLabelDrop ? (labelData) => onLabelDrop(item, labelData) : undefined}
                hideUnreadCount={hideUnreadCount}
                hideUnreadDot={hideUnreadDot}
                avatarInitials={avatarInitials}
                subjectLines={subjectLines}
              />
            ))}
          </div>
        ))}
        {footer}
      </div>
    );
  }

  return (
    <div className="bg-white dark:bg-background flex flex-col h-full overflow-hidden">
      <ConversationListHeader
        filterContent={filterContent}
        searchQuery={searchQuery}
        onSearchChange={(query) => {
          setOwnSearch(query);
          onSearchChange?.(query);
        }}
        searchPlaceholder={searchPlaceholder}
        action={
          action ??
          (actionLabel && onAction ? (
            <ConversationListActionButton onClick={onAction}>{actionLabel}</ConversationListActionButton>
          ) : undefined)
        }
      />

      {/* List */}
      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-1 md:px-0"
      >
        {header}
        {listContent}
      </div>

      {/* Pagination Controls */}
      {totalPages > 1 && getPageUrl && (
        <div className="flex-shrink-0 border-t border-gray-200 dark:border-border px-3 md:px-4 py-2.5 md:py-3 bg-white dark:bg-background">
          <div className="flex items-center justify-between">
            <div className="text-xs text-gray-500 dark:text-muted-foreground">
              <span className="hidden md:inline">
                {t('sweep.shared.paginationRangeOfTotal', {
                  from: ((currentPage - 1) * pageSize) + 1,
                  to: Math.min(currentPage * pageSize, totalCount),
                  total: totalCount,
                })}
              </span>
              <span className="md:hidden">{currentPage}/{totalPages}</span>
            </div>
            <div className="flex items-center gap-1">
              {currentPage > 1 ? (
                <Link
                  href={getPageUrl(currentPage - 1)}
                  className="h-8 w-8 p-0 inline-flex items-center justify-center rounded-md hover:bg-accent hover:text-accent-foreground"
                >
                  <ChevronLeft className="h-4 w-4" />
                </Link>
              ) : (
                <span className="h-8 w-8 p-0 inline-flex items-center justify-center rounded-md opacity-50 cursor-not-allowed">
                  <ChevronLeft className="h-4 w-4" />
                </span>
              )}
              <div className="hidden md:flex items-center gap-1 px-2">
                {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                  let pageNum: number;
                  if (totalPages <= 5) {
                    pageNum = i + 1;
                  } else if (currentPage <= 3) {
                    pageNum = i + 1;
                  } else if (currentPage >= totalPages - 2) {
                    pageNum = totalPages - 4 + i;
                  } else {
                    pageNum = currentPage - 2 + i;
                  }
                  return (
                    <Link
                      key={pageNum}
                      href={getPageUrl(pageNum)}
                      className={cn(
                        'h-8 min-w-8 px-2 text-sm rounded-md transition-colors inline-flex items-center justify-center',
                        pageNum === currentPage
                          ? 'bg-blue-600 text-white'
                          : 'hover:bg-gray-100 dark:hover:bg-secondary text-gray-600 dark:text-muted-foreground'
                      )}
                    >
                      {pageNum}
                    </Link>
                  );
                })}
              </div>
              {currentPage < totalPages ? (
                <Link
                  href={getPageUrl(currentPage + 1)}
                  className="h-8 w-8 p-0 inline-flex items-center justify-center rounded-md hover:bg-accent hover:text-accent-foreground"
                >
                  <ChevronRight className="h-4 w-4" />
                </Link>
              ) : (
                <span className="h-8 w-8 p-0 inline-flex items-center justify-center rounded-md opacity-50 cursor-not-allowed">
                  <ChevronRight className="h-4 w-4" />
                </span>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
