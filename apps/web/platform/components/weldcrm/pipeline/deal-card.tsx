
import { useRef } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { MemberAvatar } from '@/components/member-avatar';
import {
  Banknote,
  Building2,
  Calendar,
  Clock,
  Percent,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatDealDate, formatDealMoney } from '@/lib/crm/deal-format';
import { useWorkspaceFormat } from '@/lib/weldbooks/workspace-format';
import { useTranslations } from '@weldsuite/i18n/client';

interface DealCardProps {
  id: string;
  title: string;
  value: number;
  currency?: string;
  company?: {
    id: string;
    name: string;
    logoUrl?: string;
  };
  contact?: {
    id: string;
    name: string;
    email?: string;
    avatarUrl?: string;
  };
  owner?: {
    id: string;
    name: string;
    email?: string;
    avatarUrl?: string;
  };
  probability?: number;
  expectedCloseDate?: Date;
  lastActivity?: Date;
  tags?: string[];
  /** When the deal entered its stage; given only for stages that track it. */
  inStageSince?: string;
  isDragging?: boolean;
  onClick?: () => void;
  onCompanyClick?: (companyId: string) => void;
  onContactClick?: (contactId: string) => void;
}

/**
 * A card row that links to another record. A native button (so it is focusable
 * and keyboard-operable) that keeps its press from starting a card drag or
 * opening the deal; a plain div when there is nothing to open.
 */
function CardLinkRow({
  onActivate,
  className,
  children,
}: Readonly<{ onActivate?: () => void; className: string; children: React.ReactNode }>) {
  if (!onActivate) return <div className={className}>{children}</div>;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        e.preventDefault();
        onActivate();
      }}
      onMouseDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      className={cn(
        'relative z-[1] w-full text-left hover:text-gray-900 dark:hover:text-gray-100 cursor-pointer',
        className,
      )}
    >
      {children}
    </button>
  );
}

function DealCompanyRow({
  company,
  onCompanyClick,
}: Readonly<{ company: NonNullable<DealCardProps['company']>; onCompanyClick?: (companyId: string) => void }>) {
  const activate = company.id && onCompanyClick ? () => onCompanyClick(company.id) : undefined;
  const isClickable = !!activate;
  return (
    <CardLinkRow className="flex items-center gap-2 mt-2.5" onActivate={activate}>
      <Building2 className="h-3.5 w-3.5 text-gray-400 flex-shrink-0" />
      <span className={cn(
        "text-sm text-gray-600 dark:text-muted-foreground truncate",
        isClickable && "hover:underline underline-offset-2"
      )}>
        {company.name}
      </span>
    </CardLinkRow>
  );
}

function DealOwnerRow({
  displayOwner,
  contact,
  owner,
  onContactClick,
}: Readonly<{
  displayOwner: NonNullable<DealCardProps['owner']>;
  contact?: DealCardProps['contact'];
  owner?: DealCardProps['owner'];
  onContactClick?: (contactId: string) => void;
}>) {
  const clickId = contact?.id || owner?.id;
  const activate = clickId && onContactClick ? () => onContactClick(clickId) : undefined;
  const isClickable = !!activate;
  return (
    <CardLinkRow className="flex items-center gap-2 mt-2" onActivate={activate}>
      {/* The owner is a workspace member; with no owner the row shows the contact, who is not. */}
      <MemberAvatar
        userId={owner?.id}
        name={displayOwner.name}
        email={displayOwner.email}
        picture={displayOwner.avatarUrl}
        className="h-4 w-4"
        fallbackClassName="text-[9px] bg-cyan-500 text-white"
      />
      <span className={cn(
        "text-sm text-gray-600 dark:text-muted-foreground truncate",
        isClickable && "hover:underline underline-offset-2"
      )}>
        {displayOwner.name || displayOwner.email}
      </span>
    </CardLinkRow>
  );
}

const DAY_MS = 24 * 60 * 60 * 1000;

function TimeInStageRow({ since }: Readonly<{ since: string }>) {
  const t = useTranslations();
  const days = Math.max(0, Math.floor((Date.now() - new Date(since).getTime()) / DAY_MS));
  let label = t('sweep.weldcrm.dealCard.timeInStageDays', { count: days });
  if (days === 0) label = t('sweep.weldcrm.dealCard.timeInStageUnderDay');
  else if (days === 1) label = t('sweep.weldcrm.dealCard.timeInStageOneDay');
  return (
    <div className="flex items-center gap-2 mt-2">
      <Clock className="h-3.5 w-3.5 text-gray-400 flex-shrink-0" aria-hidden />
      <span className="text-sm text-gray-600 dark:text-muted-foreground">{label}</span>
    </div>
  );
}

export function DealCard({
  id,
  title,
  value,
  currency,
  company,
  contact,
  owner,
  probability,
  expectedCloseDate,
  inStageSince,
  isDragging = false,
  onClick,
  onCompanyClick,
  onContactClick,
}: Readonly<DealCardProps>) {
  const t = useTranslations();
  // Draws the amount and date again once the person's formats are known.
  useWorkspaceFormat();
  const {
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging: isSortableDragging,
  } = useSortable({ id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition: isSortableDragging ? undefined : (transition || 'transform 200ms cubic-bezier(0.18, 0.67, 0.6, 1.22)'),
  };

  const hasDragged = useRef(false);
  const startPos = useRef({ x: 0, y: 0 });

  const handleMouseDown = (e: React.MouseEvent) => {
    hasDragged.current = false;
    startPos.current = { x: e.clientX, y: e.clientY };
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    const dx = Math.abs(e.clientX - startPos.current.x);
    const dy = Math.abs(e.clientY - startPos.current.y);
    if (dx > 5 || dy > 5) {
      hasDragged.current = true;
    }
  };

  const handleClick = (e: React.MouseEvent) => {
    if (!hasDragged.current && onClick && !isSortableDragging) {
      e.stopPropagation();
      onClick();
    }
  };

  // The deal's own currency (falls back to the CRM default, not a hardcoded `$`).
  const formatCurrency = (amount: number) => {
    if (amount === 0) return null;
    return formatDealMoney(amount, currency, { compactMillions: true });
  };

  const formattedValue = formatCurrency(value);
  const displayOwner = owner || contact;

  const cardContent = (
    <>
      {/* Title */}
      <span className="text-sm font-medium text-gray-900 dark:text-foreground truncate block">
        {title || t('sweep.weldcrm.dealCard.untitledDeal')}
      </span>

      {/* Company/Record */}
      {company && <DealCompanyRow company={company} onCompanyClick={onCompanyClick} />}

      {/* Owner/Contact */}
      {displayOwner && (
        <DealOwnerRow displayOwner={displayOwner} contact={contact} owner={owner} onContactClick={onContactClick} />
      )}

      {/* Deal Value */}
      <div className="flex items-center gap-2 mt-2">
        <Banknote className="h-3.5 w-3.5 text-gray-400 flex-shrink-0" />
        {formattedValue ? (
          <span className="text-sm text-gray-600 dark:text-muted-foreground">{formattedValue}</span>
        ) : (
          <span className="text-sm text-muted-foreground">{t('sweep.weldcrm.dealCard.noValue')}</span>
        )}
      </div>

      {/* Probability */}
      {probability != null && probability > 0 && (
        <div className="flex items-center gap-2 mt-2">
          <Percent className="h-3.5 w-3.5 text-gray-400 flex-shrink-0" />
          <span className="text-sm text-gray-600 dark:text-muted-foreground">{probability}%</span>
        </div>
      )}

      {/* Close Date */}
      <div className="flex items-center gap-2 mt-2">
        <Calendar className="h-3.5 w-3.5 text-gray-400 flex-shrink-0" />
        {expectedCloseDate ? (
          <span className="text-sm tabular-nums text-gray-600 dark:text-muted-foreground">
            {formatDealDate(expectedCloseDate)}
          </span>
        ) : (
          <span className="text-sm text-muted-foreground">{t('sweep.weldcrm.dealCard.noDate')}</span>
        )}
      </div>

      {inStageSince && <TimeInStageRow since={inStageSince} />}
    </>
  );

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...listeners}
      className={cn(
        "group relative bg-white dark:bg-background rounded-lg border border-gray-125 dark:border-border",
        "hover:bg-gray-50 dark:hover:bg-secondary/70 cursor-grab active:cursor-grabbing w-full",
        "p-3 transition-all duration-200",
        isSortableDragging && "!bg-gray-100 dark:!bg-secondary !border-transparent",
        (isDragging || isSortableDragging) && "opacity-50",
        onClick && "cursor-pointer"
      )}
    >
      {onClick && !isSortableDragging ? (
        <button
          type="button"
          aria-label={title || t('sweep.weldcrm.dealCard.untitledDeal')}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onClick={handleClick}
          data-row-overlay=""
          className="absolute inset-0 rounded-lg cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      ) : null}
      {isSortableDragging ? (
        <div className="invisible">{cardContent}</div>
      ) : (
        cardContent
      )}
    </div>
  );
}
