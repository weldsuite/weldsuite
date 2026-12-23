import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { toast } from 'sonner';
import { ChevronDown, ChevronUp, Replace, Settings2, X } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { Input } from '@weldsuite/ui/components/input';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@weldsuite/ui/components/tooltip';
import { useI18n } from '@/lib/i18n/provider';
import { findMatches, replaceMatches, type FindMatch, type FindOptions } from './model/find';
import type { SheetController } from './model/sheet-controller';
import { COL_HEADER_HEIGHT } from './grid/geometry';

const DEFAULT_OPTIONS: FindOptions = { matchCase: false, wholeCell: false, formulas: false, allSheets: false };

/**
 * Find (Ctrl+F) and replace (Ctrl+H), floating over the top right of the
 * grid, under the column letters: Enter goes to the next match, Shift+Enter
 * to the previous one, Escape closes (the options first, when open). The
 * current match is selected; the grid tints all of them (`setFindHits`).
 */
export function FindBar({ controller }: { controller: SheetController }) {
  useSyncExternalStore(controller.subscribe, controller.getVersion);
  const { t, format, plural } = useI18n();
  const tf = t.weldsheets.find;
  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [opts, setOpts] = useState<FindOptions>(DEFAULT_OPTIONS);
  const [index, setIndex] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const replacing = controller.find === 'replace' && !controller.readOnly;
  const revision = controller.contentRevision;
  const activeSheet = controller.activeSheetId;

  const matches = useMemo(
    // Replacing counts only what a replace can change, on the text it rewrites.
    () => findMatches(controller, query, opts, replacing),
    // Searched again when the cells change, or the sheet does (the active sheet is searched first).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [controller, query, opts, replacing, revision, opts.allSheets ? null : activeSheet],
  );
  // The grid tints every match on this sheet, the current one stronger.
  useEffect(() => {
    controller.setFindHits(matches, index >= 0 ? (matches[index] ?? null) : null);
  }, [controller, matches, index, activeSheet]);
  useEffect(() => () => controller.setFindHits([], null), [controller]);
  /** A replace just changed the list: go to the next match once it is searched again. */
  const advanceAfterReplace = useRef(false);

  // Ctrl+F again while open: back to the search box, its text selected.
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [controller.find]);

  // A new search starts from the active cell.
  useEffect(() => setIndex(-1), [query, opts, replacing]);

  // After a replace, the next match is the first after the replaced cell in the new list
  // (the old index points one past it, the replaced cell having left the list).
  useEffect(() => {
    if (!advanceAfterReplace.current) return;
    advanceAfterReplace.current = false;
    go(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per replace, on the list it produced.
  }, [matches]);

  const go = (step: 1 | -1) => {
    if (matches.length === 0) return;
    const next = index < 0 ? firstFrom(controller, matches, step) : (index + step + matches.length) % matches.length;
    setIndex(next);
    const m = matches[next]!;
    controller.goTo(m.sheetId, m.row, m.col);
  };

  const close = () => controller.openFind(null);

  const replaceOne = () => {
    const { row, col } = controller.selection.active;
    const current = matches.find((m) => m.sheetId === controller.activeSheetId && m.row === row && m.col === col);
    const changed = current ? replaceMatches(controller, [current], query, replacement, opts) : 0;
    if (changed === 0) {
      go(1);
      return;
    }
    setIndex(-1);
    advanceAfterReplace.current = true;
  };

  const replaceAll = () => {
    const count = replaceMatches(controller, matches, query, replacement, opts);
    toast.success(plural(count, tf.replaced));
  };

  // Keys anywhere in the bar, heard on the bar itself so the options menu (portaled out of it) keeps its own Escape.
  // Enter steps through matches only from a text box: on a button it presses the button.
  const onKey = useRef<(e: KeyboardEvent) => void>(() => {});
  onKey.current = (e) => {
    if (e.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
      e.preventDefault();
      go(e.shiftKey ? -1 : 1);
    } else if ((e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'h')) {
      e.preventDefault();
      controller.openFind(e.key === 'h' ? 'replace' : 'find');
    }
  };
  const barRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const listener = (e: KeyboardEvent) => onKey.current(e);
    bar.addEventListener('keydown', listener);
    return () => bar.removeEventListener('keydown', listener);
  }, []);

  const statusText = () => {
    if (!query) return '';
    if (matches.length === 0) return tf.noResults;
    if (index < 0) return format(tf.count, { total: matches.length });
    return format(tf.position, { current: index + 1, total: matches.length });
  };
  const status = statusText();
  const setOpt = (key: keyof FindOptions, value: boolean) => setOpts((o) => ({ ...o, [key]: value }));

  return (
    <div
      ref={barRef}
      style={{ top: COL_HEADER_HEIGHT + 4 }}
      className="@container absolute right-5 z-30 w-[min(420px,calc(100%-2rem))] rounded-md border bg-popover p-2 text-sm text-popover-foreground shadow-md"
      role="search"
    >
      {/* Two fields of one width with their buttons beside them; in a narrow bar (a phone) each field has a row of its own. */}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-1 gap-y-2 @max-[23rem]:grid-cols-1">
        <div className="relative min-w-0">
          <Input ref={inputRef} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tf.placeholder} aria-label={tf.placeholder} className="h-8 pr-20" />
          <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground" aria-live="polite">
            {status}
          </span>
        </div>
        <div className="flex items-center justify-end gap-1">
          <WithTooltip label={tf.previous}>
            <Button variant="ghost" size="icon" className="size-8" onClick={() => go(-1)} disabled={matches.length === 0} aria-label={tf.previous}>
              <ChevronUp className="size-4" />
            </Button>
          </WithTooltip>
          <WithTooltip label={tf.next}>
            <Button variant="ghost" size="icon" className="size-8" onClick={() => go(1)} disabled={matches.length === 0} aria-label={tf.next}>
              <ChevronDown className="size-4" />
            </Button>
          </WithTooltip>
          <Popover>
            <WithTooltip label={tf.options}>
              <PopoverTrigger asChild>
                {/* Lit while an option is on, so a search that finds less than expected explains itself. */}
                <Button variant={Object.values(opts).some(Boolean) ? 'secondary' : 'ghost'} size="icon" className="size-8" aria-label={tf.options}>
                  <Settings2 className="size-4" />
                </Button>
              </PopoverTrigger>
            </WithTooltip>
            <PopoverContent align="end" className="flex w-60 flex-col gap-2 p-3 text-sm">
              {(['matchCase', 'wholeCell', 'formulas', 'allSheets'] as const).map((key) => (
                <label key={key} className="flex items-center gap-2">
                  <Checkbox checked={opts[key]} onCheckedChange={(v) => setOpt(key, v === true)} />
                  {tf[key]}
                </label>
              ))}
            </PopoverContent>
          </Popover>
          {!controller.readOnly && (
            <WithTooltip label={tf.replace}>
              <Button
                variant={replacing ? 'secondary' : 'ghost'}
                size="icon"
                className="size-8"
                onClick={() => controller.openFind(replacing ? 'find' : 'replace')}
                aria-label={tf.replace}
              >
                <Replace className="size-4" />
              </Button>
            </WithTooltip>
          )}
          <WithTooltip label={tf.close}>
            <Button variant="ghost" size="icon" className="size-8" onClick={close} aria-label={tf.close}>
              <X className="size-4" />
            </Button>
          </WithTooltip>
        </div>
        {replacing && (
          <>
            <Input value={replacement} onChange={(e) => setReplacement(e.target.value)} placeholder={tf.replacePlaceholder} aria-label={tf.replacePlaceholder} className="h-8 min-w-0" />
            <div className="flex items-center gap-1">
              <Button variant="outline" size="sm" className="h-8 flex-1" onClick={replaceOne} disabled={matches.length === 0}>
                {tf.replace}
              </Button>
              <Button variant="outline" size="sm" className="h-8 flex-1" onClick={replaceAll} disabled={matches.length === 0}>
                {tf.replaceAll}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** What an icon button does, in our own tooltip (its `aria-label` says the same to a screen reader). */
function WithTooltip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** The first match after the active cell (before it, going back), wrapping round. */
function firstFrom(ctl: SheetController, matches: FindMatch[], step: 1 | -1): number {
  const { row, col } = ctl.selection.active;
  const here = (m: FindMatch) => m.sheetId === ctl.activeSheetId;
  const after = (m: FindMatch) => m.row > row || (m.row === row && m.col > col);
  const before = (m: FindMatch) => m.row < row || (m.row === row && m.col < col);
  if (step === 1) {
    // Past the last one here: the first on the next sheet searched (they follow the active sheet's).
    const i = matches.findIndex((m) => (here(m) && after(m)) || !here(m));
    return i >= 0 ? i : 0;
  }
  for (let i = matches.length - 1; i >= 0; i--) if (here(matches[i]!) && before(matches[i]!)) return i;
  return matches.length - 1;
}
