import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowDownAZ, ArrowDownZA } from 'lucide-react';
import { toast } from 'sonner';
import { listOptions } from '@weldsuite/sheets-engine';
import { Button } from '@weldsuite/ui/components/button';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { Command, CommandGroup, CommandItem, CommandList, CommandSeparator } from '@weldsuite/ui/components/command';
import { Input } from '@weldsuite/ui/components/input';
import { PickerCheck } from '@weldsuite/ui/components/picker-menu';
import { Popover, PopoverAnchor, PopoverContent } from '@weldsuite/ui/components/popover';
import { useI18n } from '@/lib/i18n/provider';
import type { Rect } from '../grid/geometry';
import type { SheetController } from '../model/sheet-controller';
import { filterValues, setFilterColumn, sortByColumn } from '../model/rules';
import { fromDraft, toDraft } from './conditions';
import { ConditionFields } from './fields';

/** Values listed at most in the filter menu; the search box reaches the rest. */
const MAX_VALUES = 500;

/**
 * A popover pinned to a cell of the grid, under its start or end edge; it
 * flips and shifts to stay inside the viewport. Its content is a stock
 * Command list, which takes the keyboard when it opens (arrows move through
 * the rows, Enter picks one); its highlighted row shows where the keyboard is,
 * so the list itself draws no focus outline.
 */
function CellPopover({
  rect,
  onClose,
  className,
  align = 'end',
  children,
}: {
  rect: Rect;
  onClose: () => void;
  className: string;
  align?: 'start' | 'end';
  children: ReactNode;
}) {
  const content = useRef<HTMLDivElement>(null);
  return (
    <Popover open onOpenChange={(open) => !open && onClose()}>
      <PopoverAnchor asChild>
        <div className="pointer-events-none absolute" style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }} />
      </PopoverAnchor>
      <PopoverContent
        ref={content}
        align={align}
        collisionPadding={8}
        className={className}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (content.current?.querySelector<HTMLElement>('[cmdk-root]') ?? content.current)?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}

/** Keys the Command list would take from a field inside it (to move its highlight, or pick a row with Enter). */
const LIST_KEYS = new Set(['Enter', 'ArrowUp', 'ArrowDown', 'Home', 'End']);
const keepKeys = (e: KeyboardEvent) => {
  if (LIST_KEYS.has(e.key)) e.stopPropagation();
};

/** No row of the list is highlighted. Not empty: the list would then highlight its first row, a sort, by itself. */
const NO_ROW = 'none';

/**
 * The highlighted row of a filter menu, while the keyboard is in its search
 * box too. There Enter picks a row only after the arrows went to it: not the
 * one that was highlighted when the menu opened (it sorts the column), nor
 * the one the pointer is on.
 */
function useSearchedList(below: string | null, above: string) {
  const [highlighted, setHighlighted] = useState('');
  const byArrows = useRef(false);
  const leave = () => {
    byArrows.current = false;
    setHighlighted(NO_ROW);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    switch (e.key) {
      case 'Home':
      case 'End':
        e.stopPropagation();
        break;
      case 'Enter':
        if (!byArrows.current) e.stopPropagation();
        break;
      case 'ArrowDown':
      case 'ArrowUp': {
        // The first arrow goes to the row next to the box; the list takes it from there.
        if (byArrows.current) break;
        e.preventDefault();
        const next = e.key === 'ArrowDown' ? below : above;
        if (next === null) break;
        byArrows.current = true;
        setHighlighted(next);
        break;
      }
      default:
        leave();
    }
  };
  return {
    list: {
      value: highlighted,
      onValueChange: setHighlighted,
      onPointerMove: () => {
        byArrows.current = false;
      },
    },
    box: { onFocus: leave, onKeyDown },
    leave,
  };
}

/** The menu of a filter column: sort, filter by condition, filter by values. */
export function FilterMenu({ controller, col, rect, onClose }: { controller: SheetController; col: number; rect: Rect; onClose: () => void }) {
  const { t, format } = useI18n();
  const tf = t.weldsheets.filterMenu;
  const td = t.weldsheets.data;
  const locale = controller.options.formulaLocale;
  const column = controller.sheet.filter?.columns.find((c) => c.col === col);
  const [draft, setDraft] = useState(() => toDraft(column?.condition, locale));
  const [hidden, setHidden] = useState(() => new Set(column?.hiddenValues ?? []));
  const [search, setSearch] = useState('');
  const values = useMemo(() => filterValues(controller, col), [controller, col]);
  const label = (key: string, text: string) => (key === '' ? tf.blanks : text);
  const needle = search.trim().toLowerCase();
  const matching = needle ? values.filter((v) => label(v.key, v.label).toLowerCase().includes(needle)) : values;
  const shown = matching.slice(0, MAX_VALUES);
  const { list, box, leave } = useSearchedList(matching.length > 0 ? 'all' : null, 'sort-desc');

  const sort = (descending: boolean) => {
    const problem = sortByColumn(controller, col, descending);
    if (problem) toast.error(problem === 'merged' ? td.sortMerged : td.sortNothing);
    onClose();
  };

  const toggle = (key: string, visible: boolean) => {
    setHidden((prev) => {
      const next = new Set(prev);
      if (visible) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const apply = () => {
    const condition = fromDraft(draft, locale);
    if (condition === null) {
      toast.error(tf.invalid);
      return;
    }
    setFilterColumn(controller, col, { hiddenValues: [...hidden], ...(condition && { condition }) });
    onClose();
  };

  // One box for all the values listed (those the search finds): ticked when every one shows, dashed when some do.
  const visibleCount = matching.filter((v) => !hidden.has(v.key)).length;
  let allChecked: boolean | 'indeterminate' = 'indeterminate';
  if (visibleCount === matching.length) allChecked = true;
  else if (visibleCount === 0) allChecked = false;
  /** Ticks or unticks the values listed; the ones a search leaves out keep their tick. */
  const toggleListed = () => {
    setHidden((prev) => {
      const next = new Set(prev);
      for (const { key } of matching) {
        if (allChecked === true) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  };

  return (
    <CellPopover rect={rect} onClose={onClose} align="start" className="flex max-h-(--radix-popover-content-available-height) w-72 flex-col p-0">
      <Command shouldFilter={false} className="min-h-0 flex-1 outline-none" {...list}>
        <CommandList className="max-h-none outline-none">
          <CommandGroup>
            <CommandItem value="sort-asc" onSelect={() => sort(false)}>
              <ArrowDownAZ />
              {td.sortAsc}
            </CommandItem>
            <CommandItem value="sort-desc" onSelect={() => sort(true)}>
              <ArrowDownZA />
              {td.sortDesc}
            </CommandItem>
          </CommandGroup>
          <CommandSeparator />
          <CommandGroup heading={tf.byCondition}>
            <div className="px-2 pb-1">
              <ConditionFields draft={draft} onChange={setDraft} onKeyDown={keepKeys} />
            </div>
          </CommandGroup>
          <CommandSeparator />
          <CommandGroup heading={tf.byValues}>
            <div className="px-2 pb-1">
              {/* The arrows go on to the rows around it; Home and End stay in the box. */}
              <Input
                type="search"
                // The browser draws the cross that empties it: light in dark mode.
                className="dark:[color-scheme:dark]"
                placeholder={tf.search}
                aria-label={tf.search}
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  leave();
                }}
                {...box}
              />
            </div>
            {matching.length > 0 && (
              <CommandItem value="all" onSelect={toggleListed}>
                <Checkbox checked={allChecked} className="pointer-events-none" />
                {tf.selectAll}
              </CommandItem>
            )}
            <p role="status" className="px-2 text-sm text-muted-foreground not-empty:py-1.5">
              {matching.length === 0 && needle ? tf.noMatches : null}
            </p>
            <div className="max-h-52 overflow-y-auto outline-none" tabIndex={-1}>
              {shown.map((v) => (
                <CommandItem key={v.key} value={`value:${v.key}`} onSelect={() => toggle(v.key, hidden.has(v.key))}>
                  <Checkbox checked={!hidden.has(v.key)} className="pointer-events-none" />
                  <span className="min-w-0 flex-1 truncate">{label(v.key, v.label)}</span>
                  <span className="text-xs text-muted-foreground">{v.count}</span>
                </CommandItem>
              ))}
            </div>
            {matching.length > MAX_VALUES && <p className="px-2 py-1.5 text-xs text-muted-foreground">{format(tf.showingFirst, { count: MAX_VALUES })}</p>}
          </CommandGroup>
        </CommandList>
      </Command>
      <div className="flex shrink-0 justify-end gap-2 border-t p-2">
        <Button variant="outline" size="sm" onClick={onClose}>
          {tf.cancel}
        </Button>
        <Button size="sm" onClick={apply}>
          {tf.ok}
        </Button>
      </div>
    </CellPopover>
  );
}

/** The choices of a dropdown cell (data validation list). */
export function ListMenu({ controller, row, col, rect, onClose }: { controller: SheetController; row: number; col: number; rect: Rect; onClose: () => void }) {
  const rule = controller.validationAt(row, col);
  const options = rule ? listOptions(controller.engine, controller.activeSheetId, rule) : [];
  const current = controller.inputText(row, col).toLowerCase();
  // The list opens on the cell's own value, so Enter keeps it and the arrows move from there.
  const [highlighted, setHighlighted] = useState(() => options.find((option) => option.toLowerCase() === current)?.trim() ?? '');
  const choose = (option: string) => {
    controller.setInput(row, col, option);
    onClose();
  };
  return (
    // As wide as its longest option, within limits; a longer one wraps.
    <CellPopover rect={rect} onClose={onClose} align="start" className="w-max max-w-80 min-w-56 p-0">
      <Command shouldFilter={false} value={highlighted} onValueChange={setHighlighted} className="outline-none">
        <CommandList className="max-h-72 outline-none">
          <CommandGroup>
            {options.map((option) => (
              <CommandItem key={option} value={option} onSelect={() => choose(option)}>
                <span className="min-w-0 flex-1 break-words">{option}</span>
                <PickerCheck selected={option.toLowerCase() === current} />
              </CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
      </Command>
    </CellPopover>
  );
}
