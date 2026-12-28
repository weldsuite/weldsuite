
import React from 'react';
import { Star } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useTranslations } from '@weldsuite/i18n/client';
import { getLocale } from '@/lib/i18n';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { Button } from '@weldsuite/ui/components/button';
import { Avatar, AvatarFallback, AvatarImage } from '@weldsuite/ui/components/avatar';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from '@weldsuite/ui/components/context-menu';
import { cn } from '@/lib/utils';
import { preventShiftClickTextSelection, releaseMouseFocus } from '@/lib/range-selection';
import { toCalendarDay } from '@/lib/calendar-day';
import { CalendarDayText } from '@/components/calendar-day-text';
import { RatingControl } from '@/components/custom-fields/rating-control';
import { useAppApiClient } from '@/lib/api/use-app-api';
import { MemberSelect } from '@/components/team/member-select';
import { gridRowHeight } from '../utils/row-height';
import { useGridRowContext } from '../context';
import { useIsCellEditing, setEditingCellValue } from '../editing-store';
import { GridColumnDef, EditorProps, OpenPopover } from '../types';
import {
  TextEditor,
  EmailEditor,
  PhoneEditor,
  NumberEditor,
  CurrencyEditor,
  DateEditor,
  SelectEditor,
  MultiSelectEditor,
  CheckboxEditor,
  LocationEditor,
  UrlEditor,
} from '../editors';
import { formatCurrency, formatPercent } from '../utils/calculations';
import { UrlLink, toHref } from './url-link';
import { asText } from '@weldsuite/text';
import { numberRangeError } from '../utils/number-range';

interface GridCellProps<TEntity> {
  entity: TEntity;
  column: GridColumnDef<TEntity>;
  isFirstColumn: boolean;
  isPopoverOpen: boolean;
  /** The row's selection checkbox, shown in the name column. */
  isRowSelected: boolean;
}

function cellPadding(isFirstColumn?: boolean, compact?: boolean): string {
  if (isFirstColumn) return compact ? '0 6px 0 8px' : '0 12px 0 20px';
  return compact ? '0 6px' : '0 12px';
}

const CELL_FOCUS_CLASS =
  'group/cell focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring';

// How far the favourite star sits into the name cell's right padding. Keep in
// step with the star button's `-mr-[4px]`.
const FAVORITE_BLEED_PX = 4;

const CELL_CONTENT_STYLE: React.CSSProperties = {
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  width: '100%',
  height: '100%',
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
};

// Cell wrapper component. A clickable cell is a native <button> (display
// cells) or, when it hosts its own controls (checkbox, favourite star), a
// plain box with a stretched button behind them.
const CellWrapper: React.FC<{
  children: React.ReactNode;
  onClick?: () => void;
  isFirstColumn?: boolean;
  compact?: boolean;
  isEditing?: boolean;
  /** Accessible name for the stretched button; required with `hasControls`. */
  label?: string;
  /** The cell contains interactive children, so it cannot itself be a button. */
  hasControls?: boolean;
  /**
   * Pixels the content box may extend into the cell's right padding, so a
   * trailing control can sit closer to the cell border (with a matching
   * negative right margin) without being clipped. Text still ends where it
   * did.
   */
  bleedRight?: number;
  /**
   * Drop the cell's own padding so the child can span the whole cell. The
   * padding is handed down as `--grid-cell-padding` for the child to apply,
   * which keeps its content where a padded cell would put it.
   */
  flush?: boolean;
}> = ({ children, onClick, isFirstColumn, compact, isEditing, label, hasControls, bleedRight, flush }) => {
  const padding = cellPadding(isFirstColumn, compact);
  const style: React.CSSProperties = {
    height: compact ? '21px' : `${gridRowHeight()}px`,
    width: '100%',
    display: 'flex',
    alignItems: 'center',
    overflow: 'hidden',
    padding: flush ? 0 : padding,
    ...(flush ? { ['--grid-cell-padding' as string]: padding } : null),
    cursor: onClick ? 'pointer' : 'default',
    fontSize: compact ? '12px' : undefined,
    position: isEditing || (onClick && hasControls) ? 'relative' : undefined,
    zIndex: isEditing ? 1 : undefined,
  };

  if (onClick && !hasControls) {
    return (
      <button type="button" data-row-overlay="" aria-label={label} onClick={onClick} className={cn(CELL_FOCUS_CLASS, 'text-left')} style={style}>
        <span style={CELL_CONTENT_STYLE}>{children}</span>
      </button>
    );
  }

  return (
    <div className={CELL_FOCUS_CLASS} style={style}>
      {onClick && (
        <button
          type="button"
          aria-label={label}
          onClick={onClick}
          data-row-overlay=""
          className="absolute inset-0 cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
        />
      )}
      <div
        style={
          bleedRight
            ? {
                ...CELL_CONTENT_STYLE,
                width: `calc(100% + ${bleedRight}px)`,
                marginRight: -bleedRight,
                paddingRight: bleedRight,
                flexShrink: 0,
              }
            : CELL_CONTENT_STYLE
        }
      >
        {children}
      </div>
    </div>
  );
};

interface FavoriteButtonProps<TEntity> {
  entity: TEntity;
  entityId: string;
  field: string;
  /** The record's name, for the button's accessible name. */
  name: string;
}

function FavoriteButton<TEntity>({ entity, entityId, field, name }: Readonly<FavoriteButtonProps<TEntity>>) {
  const t = useTranslations();
  const { updateRow } = useGridRowContext<TEntity>();
  const isFavorite = !!(entity as Record<string, unknown>)[field];

  const toggleFavorite = (e: React.MouseEvent) => {
    e.stopPropagation();
    void updateRow(entityId, { [field]: !isFavorite } as Partial<TEntity>);
  };

  return (
    <Button
      variant="ghost"
      size="icon"
      // Don't let the press bubble to the cell's onMouseDown — that
      // starts a cell-range selection, which stamps
      // `body[data-grid-dragging]` and the global CSS rule then hides
      // this hover-only star between mousedown and mouseup. With the
      // button gone, the click lands on the row instead and opens the
      // object panel rather than toggling the favorite.
      onMouseDown={(e) => e.stopPropagation()}
      onClick={toggleFavorite}
      // `data-grid-hover-only` flags this as a hover-revealed ornament,
      // so the global cell-drag CSS rule can suppress it while a drag
      // selection is in flight (it would otherwise blink in/out as
      // the cursor crosses rows).
      data-grid-hover-only={isFavorite ? undefined : 'true'}
      data-testid="entity-grid-favorite"
      aria-pressed={isFavorite}
      aria-label={t(isFavorite ? 'sweep.entities.removeFromFavorites' : 'sweep.entities.addToFavorites', { name })}
      className={cn(
        "relative z-[1] size-6 -mr-[4px] rounded-[7px] transition-colors hover:bg-muted flex-shrink-0",
        isFavorite ? "inline-flex" : "hidden group-hover:inline-flex"
      )}
    >
      <Star
        className={cn(
          "h-4 w-4",
          isFavorite
            ? "fill-yellow-400 text-yellow-400"
            : "text-muted-foreground/30 hover:text-muted-foreground/60"
        )}
      />
    </Button>
  );
}

interface CompanyCellProps<TEntity> {
  entity: TEntity;
  column: GridColumnDef<TEntity>;
  isFirstColumn: boolean;
  compact: boolean;
  isRowSelected: boolean;
}

// The company/name column: the row's checkbox, avatar, link and context menu.
// They belong to the column, so they move along when the user moves it.
function CompanyCell<TEntity>({ entity, column, isFirstColumn, compact, isRowSelected }: Readonly<CompanyCellProps<TEntity>>) {
  const t = useTranslations();
  const { config, setRowSelected, selectRowRange, openRow } = useGridRowContext<TEntity>();
  const entityId = config.getEntityId(entity);
  const name = config.getEntityName(entity);
  const initials = config.getEntityInitials?.(entity) || name.charAt(0).toUpperCase();
  const avatar = config.getEntityAvatar?.(entity);
  const contextMenuItems = config.renderRowContextMenu?.(entity);

  const toggleRowSelected = (checked: boolean | 'indeterminate') => {
    setRowSelected(entityId, !!checked);
  };

  const cell = (
    <CellWrapper
      onClick={() => openRow(entity)}
      isFirstColumn={isFirstColumn}
      compact={compact}
      label={name}
      hasControls
      bleedRight={column.favoriteField ? FAVORITE_BLEED_PX : undefined}
    >
      <div className="flex items-center gap-2.5 min-w-0 flex-1">
        {config.enableRowSelection !== false && (
          <Checkbox
            checked={isRowSelected}
            onCheckedChange={toggleRowSelected}
            onMouseDown={preventShiftClickTextSelection}
            onClick={(e) => {
              e.stopPropagation();
              releaseMouseFocus(e);
              // Shift-click ticks the whole range; cancelling the click keeps
              // the checkbox from toggling this row a second time.
              if (e.shiftKey && selectRowRange(entityId)) e.preventDefault();
            }}
            aria-label={t('sweep.entities.selectRow', { name })}
            className="relative z-[1] flex-shrink-0 rounded-[5px]"
          />
        )}
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <Avatar className="h-[22px] w-[22px] border border-border flex-shrink-0">
            <AvatarImage src={avatar} />
            <AvatarFallback className="bg-muted text-[10px] font-medium">
              {initials}
            </AvatarFallback>
          </Avatar>
          <span className="min-w-0 flex-1 font-medium text-[14px] text-foreground group-hover/cell:text-primary truncate block">
            {name}
          </span>
        </div>
      </div>
      {column.favoriteField && (
        <FavoriteButton entity={entity} entityId={entityId} field={column.favoriteField} name={name} />
      )}
    </CellWrapper>
  );

  if (!contextMenuItems) return cell;
  return (
    <ContextMenu>
      <ContextMenuTrigger className="block w-full h-full data-[state=open]:bg-muted/50">
        {cell}
      </ContextMenuTrigger>
      <ContextMenuContent className="w-52">{contextMenuItems}</ContextMenuContent>
    </ContextMenu>
  );
}

/** Everything a type-specific cell renderer needs, resolved once per cell. */
interface CellRenderCtx {
  columnId: string;
  options: GridColumnDef<unknown>['options'];
  selectConfig: GridColumnDef<unknown>['selectConfig'];
  allowCreateOption?: boolean;
  allowClear?: boolean;
  /** ISO currency code of a `currency` cell's value, when the column knows it. */
  currencyCode?: string | null;
  /** `location` cells holding one part (City / State / Country). */
  locationPart?: GridColumnDef<unknown>['locationPart'];
  /** Stars of a `rating` cell. */
  maxRating?: number;
  isFirstColumn: boolean;
  compact: boolean;
  isEditing: boolean;
  isPopoverOpen: boolean;
  /** `column.editable !== false` — gates every interactive editor below. */
  canEdit: boolean;
  value: unknown;
  entityId: string;
  /**
   * Accessible name for the cell's button while the cell is empty ("Set Phone
   * for Acme"): with no text in it, the button would have no name at all.
   */
  emptyLabel: string;
  /** Enter edit mode, honouring `config.enableInlineEditing`. */
  startEditing: () => void;
  /** Enter edit mode unconditionally (location cells). */
  forceStartEditing: () => void;
  persistValue: (newValue: unknown) => void;
  persistDate: (newValue: Date | null | undefined) => void;
  handleCommit: (finalValue?: unknown) => void;
  handleCancel: () => void;
  commitNumber: (finalValue: unknown) => void;
  setOpenPopover: (popover: OpenPopover | null) => void;
}

interface EditableCellProps {
  ctx: CellRenderCtx;
  renderEditor: () => React.ReactNode;
  children: React.ReactNode;
}

function isEmptyCellValue(value: unknown): boolean {
  if (value == null) return true;
  if (typeof value === 'string') return value.trim() === '';
  return Array.isArray(value) && value.length === 0;
}

/** Shows the editor while the cell is in edit mode, otherwise the read-only display. */
function EditableCell({ ctx, renderEditor, children }: Readonly<EditableCellProps>) {
  if (ctx.isEditing) {
    return (
      <CellWrapper isFirstColumn={ctx.isFirstColumn} compact={ctx.compact} isEditing>
        {renderEditor()}
      </CellWrapper>
    );
  }
  return (
    <CellWrapper
      isFirstColumn={ctx.isFirstColumn}
      compact={ctx.compact}
      onClick={ctx.startEditing}
      label={isEmptyCellValue(ctx.value) ? ctx.emptyLabel : undefined}
    >
      {children}
    </CellWrapper>
  );
}

type TextCellType = 'email' | 'phone' | 'text' | 'url';

const TEXT_EDITORS: Record<TextCellType, React.ComponentType<EditorProps<string>>> = {
  email: EmailEditor,
  phone: PhoneEditor,
  text: TextEditor,
  url: UrlEditor,
};

function renderTextCell(type: TextCellType, ctx: CellRenderCtx) {
  const Editor = TEXT_EDITORS[type];
  const text = (ctx.value as string | undefined) || '';
  return (
    <EditableCell
      ctx={ctx}
      renderEditor={() => (
        <Editor value={text} onCommit={ctx.handleCommit} onCancel={ctx.handleCancel} />
      )}
    >
      <span
        className={cn(
          'text-[14px] truncate',
          type === 'url' ? 'text-blue-600 dark:text-blue-400 underline' : 'text-foreground/80',
        )}
      >
        {text || null}
      </span>
    </EditableCell>
  );
}

/**
 * A link cell: a click on the link opens it, a double click edits the cell.
 * A click beside the link edits, as it does in every other cell, and so does
 * any click while the cell is empty or holds something that is not a link.
 */
function renderUrlCell(ctx: CellRenderCtx) {
  const text = (ctx.value as string | undefined) || '';
  const href = ctx.isEditing ? null : toHref(text);
  if (!href) return renderTextCell('url', ctx);
  return (
    <CellWrapper
      isFirstColumn={ctx.isFirstColumn}
      compact={ctx.compact}
      onClick={ctx.startEditing}
      label={text}
      hasControls
    >
      <UrlLink href={href} onEdit={ctx.startEditing}>
        {text}
      </UrlLink>
    </CellWrapper>
  );
}

type NumberCellType = 'number' | 'currency' | 'percent';

interface NumberCellSpec {
  Editor: React.ComponentType<EditorProps<number | string>>;
  className: string;
  display: (value: unknown, currencyCode?: string | null) => string | null;
}

/** The symbol of an ISO currency (EUR → €), for the editor's prefix. */
function currencySymbol(currencyCode: string | null | undefined): string | undefined {
  if (!currencyCode) return undefined;
  try {
    return new Intl.NumberFormat(getIntlLocale(getLocale()), { style: 'currency', currency: currencyCode })
      .formatToParts(0)
      .find((part) => part.type === 'currency')?.value;
  } catch {
    return currencyCode;
  }
}

/** A money amount in its own currency, compact (€12.5K). */
function formatMoneyCompact(value: number, currencyCode: string): string {
  try {
    return new Intl.NumberFormat(getIntlLocale(getLocale()), { style: 'currency', currency: currencyCode, notation: 'compact' }).format(value);
  } catch {
    return formatCurrency(value, { compact: true });
  }
}

const NUMBER_CELLS: Record<NumberCellType, NumberCellSpec> = {
  number: {
    Editor: NumberEditor,
    className: 'text-[14px] text-foreground/80',
    display: (v) => (typeof v === 'number' ? v.toLocaleString(getIntlLocale(getLocale())) : null),
  },
  currency: {
    Editor: CurrencyEditor,
    className: 'text-[14px] font-medium text-foreground',
    display: (v, currencyCode) => {
      if (typeof v !== 'number') return null;
      return currencyCode ? formatMoneyCompact(v, currencyCode) : formatCurrency(v, { compact: true });
    },
  },
  percent: {
    Editor: NumberEditor,
    className: 'text-[14px] text-foreground/80',
    display: (v) => (typeof v === 'number' ? formatPercent(v) : null),
  },
};

function renderNumberCell(type: NumberCellType, ctx: CellRenderCtx) {
  const { Editor, className, display } = NUMBER_CELLS[type];
  const { value } = ctx;
  return (
    <EditableCell
      ctx={ctx}
      renderEditor={() =>
        type === 'currency' ? (
          <CurrencyEditor
            value={typeof value === 'number' ? value : ''}
            onCommit={ctx.commitNumber}
            onCancel={ctx.handleCancel}
            currency={currencySymbol(ctx.currencyCode)}
          />
        ) : (
          <Editor
            value={typeof value === 'number' ? value : ''}
            onCommit={ctx.commitNumber}
            onCancel={ctx.handleCancel}
          />
        )
      }
    >
      <span className={className}>{display(value, ctx.currencyCode)}</span>
    </EditableCell>
  );
}

function locationDisplayText(value: unknown): string {
  if (!value) return '';
  if (typeof value === 'string') return value;
  if (typeof value !== 'object') return '';
  const v = value as { city?: string; state?: string; country?: string };
  return [v.city, v.state, v.country].filter(Boolean).join(', ');
}

function renderLocationCell(ctx: CellRenderCtx) {
  const displayText = locationDisplayText(ctx.value);
  if (ctx.isEditing) {
    return (
      <CellWrapper isFirstColumn={ctx.isFirstColumn} compact={ctx.compact} isEditing>
        <LocationEditor
          value={ctx.value as string | { city?: string; state?: string; country?: string } | null | undefined}
          onChange={ctx.persistValue}
          onCommit={() => setEditingCellValue(null)}
          onCancel={() => setEditingCellValue(null)}
          part={ctx.locationPart}
        />
      </CellWrapper>
    );
  }
  return (
    <CellWrapper
      isFirstColumn={ctx.isFirstColumn}
      compact={ctx.compact}
      onClick={ctx.forceStartEditing}
      label={displayText ? undefined : ctx.emptyLabel}
    >
      {displayText ? (
        <span className="text-[14px] text-foreground/80 truncate">{displayText}</span>
      ) : null}
    </CellWrapper>
  );
}

function renderStarCell(ctx: CellRenderCtx) {
  const { value } = ctx;
  return (
    <CellWrapper isFirstColumn={ctx.isFirstColumn} compact={ctx.compact}>
      <Button
        variant="ghost"
        size="icon"
        disabled={!ctx.canEdit}
        onClick={(e) => {
          e.stopPropagation();
          if (ctx.canEdit) ctx.persistValue(!value);
        }}
        className="p-0.5 rounded transition-colors hover:bg-muted disabled:opacity-70 disabled:cursor-default"
      >
        <Star
          className={cn(
            "h-4 w-4 transition-colors",
            value
              ? "fill-yellow-400 text-yellow-400"
              : "text-muted-foreground/30 hover:text-muted-foreground/60"
          )}
        />
      </Button>
    </CellWrapper>
  );
}

function renderRatingCell(ctx: CellRenderCtx) {
  return (
    <CellWrapper isFirstColumn={ctx.isFirstColumn} compact={ctx.compact}>
      <RatingControl
        def={{ config: { maxRating: ctx.maxRating } }}
        value={ctx.value}
        isSaving={!ctx.canEdit}
        onChange={ctx.persistValue}
        className="flex items-center gap-0.5"
      />
    </CellWrapper>
  );
}

function renderStaticSelectValue(value: string | null | undefined, selectConfig: GridColumnDef<unknown>['selectConfig']) {
  if (!value) return null;
  const config = selectConfig?.[value];
  if (config) {
    return (
      <span className={cn('inline-flex items-center h-[22px] px-2 rounded text-[12px] font-medium leading-none', config.bg, config.color)}>
        {config.label}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center h-[22px] px-2 rounded text-[12px] font-medium leading-none bg-secondary text-secondary-foreground">
      {value}
    </span>
  );
}

function renderSelectCell(multi: boolean, ctx: CellRenderCtx) {
  if (!ctx.canEdit) {
    return (
      <CellWrapper isFirstColumn={ctx.isFirstColumn} compact={ctx.compact}>
        {multi ? (
          <span className="flex items-center gap-1">
            {((ctx.value as string[] | undefined) || []).map((v) => (
              <React.Fragment key={v}>{renderStaticSelectValue(v, ctx.selectConfig)}</React.Fragment>
            ))}
          </span>
        ) : (
          renderStaticSelectValue(ctx.value as string | null, ctx.selectConfig)
        )}
      </CellWrapper>
    );
  }
  const common = {
    onChange: ctx.persistValue,
    onCommit: () => {},
    onCancel: () => {},
    options: ctx.options || [],
    optionConfig: ctx.selectConfig,
    onOpenChange: (open: boolean) =>
      ctx.setOpenPopover(open ? { rowId: ctx.entityId, fieldId: ctx.columnId } : null),
  };
  return (
    <CellWrapper
      isFirstColumn={ctx.isFirstColumn}
      compact={ctx.compact}
      isEditing={ctx.isPopoverOpen}
      flush={!multi}
    >
      {multi ? (
        <MultiSelectEditor
          value={(ctx.value as string[] | undefined) || []}
          allowCreate={ctx.allowCreateOption}
          {...common}
        />
      ) : (
        <SelectEditor value={ctx.value as string | null} allowClear={ctx.allowClear} {...common} />
      )}
    </CellWrapper>
  );
}

function renderCheckboxCell(ctx: CellRenderCtx) {
  if (!ctx.canEdit) {
    return (
      <CellWrapper isFirstColumn={ctx.isFirstColumn} compact={ctx.compact}>
        <Checkbox checked={!!ctx.value} disabled className="pointer-events-none opacity-70" />
      </CellWrapper>
    );
  }
  return (
    <CellWrapper isFirstColumn={ctx.isFirstColumn} compact={ctx.compact}>
      <CheckboxEditor
        value={(ctx.value as boolean | undefined) || false}
        onChange={ctx.persistValue}
        onCommit={() => {}}
        onCancel={() => {}}
      />
    </CellWrapper>
  );
}

function renderDateCell(ctx: CellRenderCtx) {
  if (!ctx.canEdit) {
    return (
      <CellWrapper isFirstColumn={ctx.isFirstColumn} compact={ctx.compact}>
        <CalendarDayText value={ctx.value} className="text-[14px] text-foreground tabular-nums truncate" />
      </CellWrapper>
    );
  }
  return (
    <CellWrapper isFirstColumn={ctx.isFirstColumn} compact={ctx.compact}>
      <DateEditor
        value={ctx.value as Date | null | undefined}
        onChange={ctx.persistDate}
        onCommit={() => {}}
        onCancel={() => {}}
      />
    </CellWrapper>
  );
}

interface TeamMemberLite {
  userId: string;
  name: string | null;
  email?: string | null;
  picture?: string | null;
}

/** Shares its query cache with `MemberSelect` (same queryKey) — no extra fetch. */
function useTeamMembersForGrid(): TeamMemberLite[] {
  const { getClient } = useAppApiClient();
  const { data } = useQuery({
    queryKey: ['team-members', 'list'],
    queryFn: async () => {
      const client = await getClient();
      return client.get<{ data: TeamMemberLite[] }>('/team-members');
    },
  });
  return data?.data ?? [];
}

interface MemberCellProps {
  ctx: CellRenderCtx;
}

/** Owner / account-manager column — shows the member's name + a picker, never a raw user id. */
function MemberCell({ ctx }: Readonly<MemberCellProps>) {
  const members = useTeamMembersForGrid();
  const userId = (ctx.value as string | null | undefined) || undefined;
  const selected = members.find((m) => m.userId === userId);
  const label = selected ? (selected.name?.trim() || selected.email || selected.userId) : null;

  if (!ctx.canEdit) {
    return (
      <CellWrapper isFirstColumn={ctx.isFirstColumn} compact={ctx.compact}>
        {label ? <span className="text-[14px] text-foreground/80 truncate">{label}</span> : null}
      </CellWrapper>
    );
  }

  return (
    <CellWrapper isFirstColumn={ctx.isFirstColumn} compact={ctx.compact}>
      <MemberSelect
        value={userId}
        onChange={(next) => ctx.persistValue(next || null)}
        placeholder="—"
        variant="assignee"
        // Owner is a single member: no "+" next to it, it would read as "add another".
        showChangeIcon={false}
      />
    </CellWrapper>
  );
}

function renderMemberCell(ctx: CellRenderCtx) {
  return <MemberCell ctx={ctx} />;
}

function renderDefaultCell(ctx: CellRenderCtx) {
  return (
    <CellWrapper isFirstColumn={ctx.isFirstColumn} compact={ctx.compact}>
      <span className="text-[14px] text-foreground/80">
        {(ctx.value as { toString(): string } | null | undefined)?.toString() || null}
      </span>
    </CellWrapper>
  );
}

// Render based on field type
function renderCellByType(type: GridColumnDef<unknown>['type'], ctx: CellRenderCtx) {
  switch (type) {
    case 'checkbox':
      return renderCheckboxCell(ctx);
    case 'rating':
      return renderRatingCell(ctx);
    case 'star':
      return renderStarCell(ctx);
    case 'email':
    case 'phone':
    case 'text':
      return renderTextCell(type, ctx);
    case 'url':
      return renderUrlCell(ctx);
    case 'number':
    case 'currency':
    case 'percent':
      return renderNumberCell(type, ctx);
    case 'date':
      return renderDateCell(ctx);
    case 'single-select':
      return renderSelectCell(false, ctx);
    case 'multi-select':
      return renderSelectCell(true, ctx);
    case 'location':
      return renderLocationCell(ctx);
    case 'member':
      return renderMemberCell(ctx);
    default:
      return renderDefaultCell(ctx);
  }
}

/**
 * Memoised, so a row that re-renders (its selection or a column changed) only
 * re-renders the cells whose own props changed.
 */
export const GridCell = React.memo(function GridCell<TEntity>({
  entity,
  column,
  isFirstColumn,
  isPopoverOpen,
  isRowSelected,
}: Readonly<GridCellProps<TEntity>>) {
  const {
    config,
    setOpenPopover,
    updateEntityField,
    updateCustomFieldValue,
    getEditValue,
  } = useGridRowContext<TEntity>();

  const t = useTranslations();
  const compact = !!config.fillViewport;
  const entityId = config.getEntityId(entity);
  const value = column.getValue(entity);
  // Subscribe only to this cell's editing flag — other cells don't re-render when
  // another cell enters edit mode.
  const isEditing = useIsCellEditing(entityId, column.id);

  // Local-only custom columns (created via addColumn) store in customFieldData.
  // Server-backed custom fields (from customFieldDefs, id starts with cf_) persist via updateEntityField.
  const isLocalOnly = column.isCustom && column.id.startsWith('custom_');

  const persistValue = (newValue: unknown) => {
    if (isLocalOnly) {
      updateCustomFieldValue(entityId, column.id, newValue);
    } else {
      void updateEntityField(entityId, column.id, newValue);
    }
  };

  const persistDate = (newValue: Date | null | undefined) => {
    if (isLocalOnly) {
      updateCustomFieldValue(entityId, column.id, newValue);
    } else {
      void updateEntityField(entityId, column.id, newValue ? toCalendarDay(newValue) : null);
    }
  };

  // Handle commit for editors. Editors may pass the final value directly
  // (uncontrolled pattern) to avoid re-rendering the entire grid on each keystroke.
  const handleCommit = (finalValue?: unknown) => {
    const committedValue = finalValue !== undefined ? finalValue : getEditValue();
    if (isLocalOnly || committedValue !== value) {
      persistValue(committedValue);
    }
    setEditingCellValue(null);
  };

  const handleCancel = () => {
    setEditingCellValue(null);
  };

  const commitNumber = (finalValue: unknown) => {
    // An empty cell has no number: it stays empty, and clearing one removes it.
    const parsed = Number.parseFloat(asText(finalValue ?? ''));
    const newValue = Number.isFinite(parsed) ? parsed : null;
    const rangeError = newValue === null ? null : numberRangeError(newValue, column, t);
    if (rangeError) {
      toast.error(rangeError);
      setEditingCellValue(null);
      return;
    }
    if (newValue !== (value ?? null)) persistValue(newValue);
    setEditingCellValue(null);
  };

  const canEdit = column.editable !== false;

  const forceStartEditing = () => {
    if (!canEdit) return;
    setEditingCellValue({ rowId: entityId, fieldId: column.id });
  };

  const startEditing = () => {
    if (config.enableInlineEditing !== false) forceStartEditing();
  };

  // Custom render function takes precedence over type-based rendering
  if (column.render) {
    return (
      <CellWrapper isFirstColumn={isFirstColumn} compact={compact}>
        {column.render(entity, value)}
      </CellWrapper>
    );
  }

  if (column.type === 'company') {
    return (
      <CompanyCell
        entity={entity}
        column={column}
        isFirstColumn={isFirstColumn}
        compact={compact}
        isRowSelected={isRowSelected}
      />
    );
  }

  return renderCellByType(column.type, {
    columnId: column.id,
    options: column.options,
    selectConfig: column.selectConfig,
    allowCreateOption: column.allowCreateOption,
    allowClear: column.allowClear,
    currencyCode: column.getCurrency?.(entity),
    locationPart: column.locationPart,
    maxRating: column.maxRating,
    isFirstColumn,
    compact,
    isEditing,
    isPopoverOpen,
    canEdit,
    value,
    entityId,
    emptyLabel: t('sweep.entities.setFieldForRecord', { field: column.name, name: config.getEntityName(entity) }),
    startEditing,
    forceStartEditing,
    persistValue,
    persistDate,
    handleCommit,
    handleCancel,
    commitNumber,
    setOpenPopover,
  });
}) as <TEntity>(props: Readonly<GridCellProps<TEntity>>) => React.ReactElement;
