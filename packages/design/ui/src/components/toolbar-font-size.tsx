import * as React from 'react';
import { Check, Minus, Plus } from 'lucide-react';

import { Popover, PopoverAnchor, PopoverContent } from '@weldsuite/ui/components/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@weldsuite/ui/components/tooltip';
import { cn } from '@weldsuite/ui/lib/utils';

/** The sizes offered when an editor brings no list of its own, in points. */
export const FONT_SIZES: readonly number[] = [8, 9, 10, 11, 12, 14, 18, 24, 30, 36, 48, 60, 72, 96];
const MIN_SIZE = 1;
const MAX_SIZE = 400;
/** Space kept between the list and the window's edge. */
const EDGE_GAP = 8;

export interface ToolbarFontSizeLabels {
  /** Names the field and its list ("Font size"). */
  size: string;
  decrease: string;
  increase: string;
}

export interface ToolbarFontSizeProps {
  /** The size of what is selected; undefined when that has several. */
  value: number | undefined;
  onChange: (size: number) => void;
  labels: ToolbarFontSizeLabels;
  /** The sizes in the list, ascending. */
  sizes?: readonly number[];
  /** A choice before the sizes that isn't a number, such as text that fits its box by itself. */
  auto?: { label: string; active: boolean; onSelect: () => void };
  disabled?: boolean;
  /** The field is done with (a choice, Enter or Escape): the editor takes typing back. */
  onDone?: () => void;
  /** Where the buttons' tooltips open; below in an editor's top row, clear of the header. */
  tooltipSide?: 'top' | 'bottom';
  className?: string;
}

/** The next size of the list up or down; past its ends, in steps of its own. */
export function stepFontSize(size: number, dir: 1 | -1, sizes: readonly number[] = FONT_SIZES): number {
  if (dir > 0) return sizes.find((s) => s > size) ?? Math.min(MAX_SIZE, size + 12);
  return [...sizes].reverse().find((s) => s < size) ?? Math.max(MIN_SIZE, size - 1);
}

/** What was typed as a size ("10.5", or "10,5"), or null when it isn't one. */
function readSize(text: string): number | null {
  const size = Number(text.trim().replace(',', '.'));
  return text.trim() !== '' && size >= MIN_SIZE && size <= MAX_SIZE ? size : null;
}

const STEP_BUTTON =
  'inline-flex h-7 min-w-7 shrink-0 items-center justify-center rounded-md px-1 text-foreground hover:bg-accent disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-4';

function StepButton({ label, side, disabled, onClick, children }: Readonly<{ label: string; side?: 'top' | 'bottom'; disabled?: boolean; onClick: () => void; children: React.ReactNode }>) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {/* Keeps focus (and the caret or selection) in the editor. */}
        <button type="button" className={STEP_BUTTON} aria-label={label} disabled={disabled} onClick={onClick} onMouseDown={(e) => e.preventDefault()}>
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent side={side}>{label}</TooltipContent>
    </Tooltip>
  );
}

/** What the arrow keys can be on: the choice that isn't a number, or a size. */
type Choice = number | 'auto';

/**
 * The editors' font size: −, the size, +. A click in the size selects the
 * number, to type over, and opens the list of sizes under it. Typing keeps the
 * focus in the field, so the list is walked with the arrow keys from there.
 */
export function ToolbarFontSize({ value, onChange, labels, sizes = FONT_SIZES, auto, disabled, onDone, tooltipSide, className }: Readonly<ToolbarFontSizeProps>) {
  const listId = React.useId();
  const input = React.useRef<HTMLInputElement>(null);
  const list = React.useRef<HTMLDivElement>(null);
  const [open, setOpen] = React.useState(false);
  /** What is being typed; null shows the size of the selection. */
  const [draft, setDraft] = React.useState<string | null>(null);
  /** The choice the arrow keys are on. */
  const [active, setActive] = React.useState<Choice | null>(null);
  /** Set once the field is done with, so leaving it doesn't apply what was typed again. */
  const settled = React.useRef(false);

  const chosen: Choice | undefined = auto?.active ? 'auto' : value;
  const choices: Choice[] = auto ? ['auto', ...sizes] : [...sizes];
  const size = value === undefined ? '–' : String(Math.round(value * 10) / 10);
  const shown = auto?.active ? auto.label : size;

  const show = () => {
    setActive(null);
    setOpen(true);
  };
  const apply = (next: Choice | null) => {
    setDraft(null);
    setOpen(false);
    if (next === null || next === chosen) return;
    if (next === 'auto') auto?.onSelect();
    else onChange(next);
  };
  const finish = (next: Choice | null) => {
    settled.current = true;
    apply(next);
    // An editor only takes typing back when no field has it.
    input.current?.blur();
    onDone?.();
  };
  const typed = () => (draft === null ? null : readSize(draft));
  /** The next choice from the one the keys are on, else from the size in use, which need not be in the list. */
  const move = (dir: 1 | -1) => {
    if (!open) return show();
    const from = active ?? chosen;
    let next: Choice | undefined;
    if (from === undefined) next = dir > 0 ? choices[0] : choices.at(-1);
    else if (choices.includes(from)) next = choices[choices.indexOf(from) + dir];
    else next = dir > 0 ? sizes.find((s) => s > (from as number)) : ([...sizes].reverse().find((s) => s < (from as number)) ?? choices[0]);
    if (next !== undefined) setActive(next);
  };

  // The size in use, or the one the arrow keys are on, is in sight.
  React.useLayoutEffect(() => {
    if (!open) return;
    list.current?.querySelector(active === null ? '[aria-selected="true"]' : '[data-active]')?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  return (
    <div data-slot="toolbar-font-size" className={cn('flex shrink-0 items-center gap-0.5', className)}>
      <StepButton label={labels.decrease} side={tooltipSide} disabled={disabled || value === undefined} onClick={() => value !== undefined && onChange(stepFontSize(value, -1, sizes))}>
        <Minus aria-hidden="true" />
      </StepButton>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverAnchor asChild>
          <input
            ref={input}
            role="combobox"
            aria-label={labels.size}
            aria-haspopup="listbox"
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            aria-activedescendant={open && active !== null ? `${listId}-${active}` : undefined}
            autoComplete="off"
            inputMode="decimal"
            value={draft ?? shown}
            disabled={disabled}
            onMouseDown={(e) => {
              if (e.button !== 0) return;
              show();
              // The first click selects the number; the browser would put the caret in it. The next ones do.
              if (document.activeElement === e.currentTarget) return;
              e.preventDefault();
              e.currentTarget.focus();
            }}
            onFocus={(e) => {
              settled.current = false;
              e.currentTarget.select();
            }}
            onChange={(e) => {
              setDraft(e.target.value);
              setActive(null);
            }}
            onBlur={() => {
              if (!settled.current) apply(typed());
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                finish(active ?? typed());
              } else if (e.key === 'Escape') {
                e.preventDefault();
                finish(null);
              } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                move(e.key === 'ArrowDown' ? 1 : -1);
              }
            }}
            className={cn('h-7 rounded-md bg-transparent text-center text-xs tabular-nums outline-none hover:bg-accent focus:bg-accent disabled:opacity-40', auto ? 'w-11' : 'w-9')}
          />
        </PopoverAnchor>
        <PopoverContent
          ref={list}
          id={listId}
          role="listbox"
          aria-label={labels.size}
          align="center"
          collisionPadding={EDGE_GAP}
          className="max-h-(--radix-popover-content-available-height) w-auto min-w-20 overflow-y-auto p-1"
          // The focus stays in the field.
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          onInteractOutside={(e) => {
            if (input.current?.contains(e.target as Node)) e.preventDefault();
          }}
          onMouseDown={(e) => e.preventDefault()}
        >
          {choices.map((choice) => (
            <button
              key={choice}
              type="button"
              id={`${listId}-${choice}`}
              role="option"
              tabIndex={-1}
              aria-selected={choice === chosen}
              data-active={choice === active || undefined}
              className="flex w-full cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm tabular-nums select-none hover:bg-accent hover:text-accent-foreground data-active:bg-accent data-active:text-accent-foreground"
              onPointerMove={() => setActive(null)}
              onClick={() => finish(choice)}
            >
              {choice === 'auto' ? auto?.label : choice}
              {choice === chosen && <Check aria-hidden="true" className="ml-auto size-4 text-muted-foreground" />}
            </button>
          ))}
        </PopoverContent>
      </Popover>
      <StepButton label={labels.increase} side={tooltipSide} disabled={disabled || value === undefined} onClick={() => value !== undefined && onChange(stepFontSize(value, 1, sizes))}>
        <Plus aria-hidden="true" />
      </StepButton>
    </div>
  );
}
