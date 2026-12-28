
import React, { useState, useCallback, type CSSProperties } from 'react';
import { MemberAvatar } from '@/components/member-avatar';
import { useTranslations } from '@weldsuite/i18n/client';
import { useUses24HourClock } from '@/lib/i18n/clock';
import { Link } from '@/lib/router';
import { Star, Pin, Paperclip, Flag, Clock } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from '@weldsuite/ui/components/context-menu';
import type { ConversationItem, ConversationListItemProps } from './types';
import { getAvatarColor, getLabelColor, filterDisplayLabels, formatListDate } from './utils';

type LabelDropHandler = ConversationListItemProps['onLabelDrop'];

const MAIL_LABEL_MIME = 'application/x-mail-label';

/** Drag-and-drop handling for dropping a mail label onto a list row. */
function useLabelDrop(onLabelDrop: LabelDropHandler) {
  const [isDragOver, setIsDragOver] = useState(false);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    if (!onLabelDrop) return;
    if (e.dataTransfer.types.includes(MAIL_LABEL_MIME)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    }
  }, [onLabelDrop]);

  const handleDragEnter = useCallback((e: React.DragEvent) => {
    if (!onLabelDrop) return;
    if (e.dataTransfer.types.includes(MAIL_LABEL_MIME)) {
      e.preventDefault();
      setIsDragOver(true);
    }
  }, [onLabelDrop]);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    if (!onLabelDrop) return;
    // Only clear if leaving the item entirely (not entering a child)
    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
      setIsDragOver(false);
    }
  }, [onLabelDrop]);

  const handleDrop = useCallback((e: React.DragEvent) => {
    if (!onLabelDrop) return;
    e.preventDefault();
    setIsDragOver(false);
    const raw = e.dataTransfer.getData(MAIL_LABEL_MIME);
    if (!raw) return;
    try {
      const labelData = JSON.parse(raw);
      onLabelDrop(labelData);
    } catch { /* ignore invalid data */ }
  }, [onLabelDrop]);

  return {
    isDragOver,
    dragHandlers: {
      onDragOver: handleDragOver,
      onDragEnter: handleDragEnter,
      onDragLeave: handleDragLeave,
      onDrop: handleDrop,
    },
  };
}

function ItemAvatar({ item, showUnreadDot, maxInitials }: Readonly<{
  item: ConversationItem;
  showUnreadDot: boolean;
  maxInitials?: 1 | 2;
}>) {
  const person = item.avatarPerson ?? { name: item.name, email: item.email };
  return (
    <div className="relative flex-shrink-0 mt-[3px]">
      {item.avatar ?? (
        <MemberAvatar
          name={person.name}
          email={person.email}
          picture={item.avatarUrl}
          maxInitials={maxInitials}
          className="w-7 h-7"
          fallbackClassName="text-white font-semibold text-xs"
          fallbackStyle={{ backgroundColor: getAvatarColor(person.name || '') }}
        />
      )}
      {showUnreadDot && (
        <div className="absolute top-1/2 -translate-y-1/2 -left-2.5 w-1.5 h-1.5 rounded-full bg-blue-600" />
      )}
    </div>
  );
}

function LabelBadges({ item, labels }: Readonly<{ item: ConversationItem; labels: string[] }>) {
  if (labels.length === 0) return null;
  return (
    <div className="flex gap-1 flex-wrap mt-2">
      {labels.slice(0, 3).map((labelName) => {
        const color = item.labelColors?.[labelName] ?? getLabelColor(labelName);
        return (
          <span
            key={labelName}
            // Lighter text on a dark background: the colour itself is too dark to read there.
            className="px-2 py-0.5 rounded text-[12px] font-medium text-(--label-color) dark:text-[color-mix(in_oklab,var(--label-color),white_55%)]"
            style={{ '--label-color': color, backgroundColor: `${color}15` } as CSSProperties}
          >
            {labelName}
          </span>
        );
      })}
      {labels.length > 3 && (
        <span className="text-[10px] text-muted-foreground">
          +{labels.length - 3}
        </span>
      )}
    </div>
  );
}

function ItemHeader({
  item,
  hasUnread,
  isPinned,
}: Readonly<{
  item: ConversationItem;
  hasUnread: boolean;
  isPinned?: boolean;
}>) {
  const t = useTranslations();
  // The time follows a change of the chosen clock.
  useUses24HourClock();
  const date = new Date(item.date);
  return (
    <div className="flex items-center justify-between gap-2">
      <div className="flex items-center gap-1.5 min-w-0">
        <span
          className={cn(
            'text-sm truncate',
            hasUnread ? 'font-semibold text-gray-900 dark:text-foreground' : 'font-medium text-gray-500 dark:text-muted-foreground'
          )}
        >
          {item.namePrefix && (
            <span className="font-normal text-muted-foreground">{item.namePrefix} </span>
          )}
          {item.name || t('sweep.shared.unknown')}
        </span>
        {item.messageCount > 1 && (
          <span
            role="img"
            aria-label={t('sweep.shared.messageCount', { count: item.messageCount })}
            className="h-[16px] min-w-[16px] flex items-center justify-center rounded-full border border-gray-200 dark:border-border px-[4px] text-[10.5px] leading-none font-medium tabular-nums text-muted-foreground flex-shrink-0 select-none"
          >
            {item.messageCount}
          </span>
        )}
      </div>
      <div className="flex items-center gap-1.5 flex-shrink-0">
        {item.hasAttachments && (
          <Paperclip className="h-3 w-3 text-gray-400 dark:text-muted-foreground" />
        )}
        {isPinned && <Pin className="h-3 w-3 text-blue-500 fill-blue-500" />}
        {item.isImportant && (
          <Flag
            className="h-3 w-3 text-orange-500 fill-orange-500"
            role="img"
            aria-label={item.importantLabel}
          />
        )}
        {item.isStarred && (
          <Star className="size-[11.5px] text-yellow-500 fill-yellow-500 -translate-y-[1.5px]" />
        )}
        {item.indicators}
        {/* A row from elsewhere (an AI's email list) may not know when it came in. */}
        {!Number.isNaN(date.getTime()) && (
          <span className="text-[11.5px] text-muted-foreground">
            {formatListDate(date)}
          </span>
        )}
      </div>
    </div>
  );
}

function getRowStateClass(isDragOver: boolean, isSelected?: boolean): string {
  if (isDragOver) return 'bg-blue-50 dark:bg-blue-950/30 ring-2 ring-inset ring-blue-400 dark:ring-blue-500';
  return isSelected ? 'bg-accent' : 'hover:bg-gray-50 dark:hover:bg-secondary';
}

export function ConversationListItem({
  item,
  href,
  isSelected,
  isPinned,
  onClick,
  contextMenuContent,
  onLabelDrop,
  compact,
  hideUnreadCount = false,
  avatarInitials,
  subjectLines = 1,
  action,
}: Readonly<ConversationListItemProps>) {
  const t = useTranslations();
  const hasUnread = item.unreadCount > 0;
  const displayLabels = filterDisplayLabels(item.labels);
  const { isDragOver, dragHandlers } = useLabelDrop(onLabelDrop);

  const rowClass = cn(
    'group border-b border-gray-100 dark:border-border transition-colors',
    // In compact mode the row may be stretched by FitContent; make it a
    // vertical flex so any extra height is split equally above and below
    // the content (otherwise top/bottom padding looks lopsided).
    compact ? 'flex flex-col justify-center' : 'block',
    getRowStateClass(isDragOver, isSelected)
  );

  const body = (
      <div className={cn('px-3 md:px-4', compact ? 'py-2' : 'py-3')}>
        <div className="flex items-start gap-2.5">
          {/* Avatar */}
          <ItemAvatar item={item} showUnreadDot={hasUnread && !isSelected} maxInitials={avatarInitials} />

          {/* Content */}
          <div className="flex-1 min-w-0">
            <ItemHeader item={item} hasUnread={hasUnread} isPinned={isPinned} />
            {/* The lines under the name keep clear of the action at the row's bottom right, and leave it room under the time. */}
            <div className={action ? 'min-h-12 pr-24' : undefined}>
              <div
                className={cn(
                  'text-sm mt-px',
                  // Two lines kept for it, so every row is as tall, a short subject included.
                  subjectLines === 2 ? 'line-clamp-2 min-h-[2lh] break-words' : 'truncate',
                  hasUnread ? 'font-medium text-gray-800 dark:text-foreground' : 'text-gray-500 dark:text-muted-foreground'
                )}
              >
                {item.subject || t('sweep.shared.noSubject')}
              </div>
              {item.preview && (
                <div className={cn('text-[13px] truncate mt-0.5', hasUnread ? 'text-gray-500 dark:text-muted-foreground' : 'text-muted-foreground')}>
                  {item.preview}
                </div>
              )}
              {item.statusLabel && (
                <div className="mt-1 flex items-center gap-1 text-[12px] text-purple-600 dark:text-purple-400">
                  <Clock className="h-3 w-3 flex-shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.statusLabel}</span>
                </div>
              )}
              {/* Label Badges */}
              <LabelBadges item={item} labels={displayLabels} />
              {/* Unread count indicator */}
              {!hideUnreadCount && item.unreadCount > 0 && item.messageCount > 1 && (
                <div className="mt-1.5">
                  <span className="text-[10px] text-blue-600 font-medium bg-blue-50 px-1.5 py-px rounded-full">
                    {t('sweep.shared.unreadCount', { count: item.unreadCount })}
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
  );

  let content: React.ReactElement;
  if (href) {
    content = (
      <Link
        href={href}
        scroll={false}
        aria-current={isSelected ? 'true' : undefined}
        onClick={
          onClick
            ? (e) => {
                // Cmd/Ctrl/Shift-click: the browser opens the link in a new tab or window.
                if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                e.preventDefault();
                onClick();
              }
            : undefined
        }
        className={rowClass}
        {...dragHandlers}
      >
        {body}
      </Link>
    );
  } else if (onClick) {
    content = (
      <button type="button" onClick={onClick} className={cn(rowClass, 'w-full text-left')} {...dragHandlers}>
        {body}
      </button>
    );
  } else {
    content = <div className={rowClass} {...dragHandlers}>{body}</div>;
  }

  if (contextMenuContent) {
    content = (
      <ContextMenu>
        <ContextMenuTrigger asChild>
          {content}
        </ContextMenuTrigger>
        <ContextMenuContent className="w-56">
          {contextMenuContent}
        </ContextMenuContent>
      </ContextMenu>
    );
  }

  if (!action) return content;
  return (
    <div className="relative">
      {content}
      <div className="absolute bottom-3 right-3 md:right-4">{action}</div>
    </div>
  );
}
