'use client';

import { ToggleGroup, ToggleGroupItem } from '@weldsuite/ui/components/toggle-group';
import { cn } from '@weldsuite/ui/lib/utils';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

export interface SegmentedControlProps<T extends string> {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Names the group for assistive technology, e.g. "Group the invoice lines". */
  ariaLabel: string;
  size?: 'default' | 'sm';
  /**
   * `segmented` joins the choices into one bar; `chips` shows them as
   * separate pills that wrap onto more lines, for a filter above a list where
   * the choices may outgrow one row.
   */
  variant?: 'segmented' | 'chips';
  className?: string;
}

/** A chip: a pill of its own, filled when selected. */
const CHIP_ITEM =
  'h-7 min-w-0 flex-none rounded-full border border-border px-2 text-xs font-medium text-muted-foreground ' +
  'first:rounded-full last:rounded-full hover:bg-muted hover:text-foreground ' +
  'data-[state=on]:border-foreground data-[state=on]:bg-foreground data-[state=on]:text-background';

/**
 * A row of mutually exclusive choices with one always selected, for a setting
 * the view reacts to at once (a grouping, a filter): a single-select toggle
 * group, so arrow keys move between the segments and a screen reader says
 * which is on. Pressing the selected segment keeps it selected. It holds no
 * translations: every word comes from props.
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  size = 'sm',
  variant = 'segmented',
  className,
}: Readonly<SegmentedControlProps<T>>) {
  const chips = variant === 'chips';
  // The taller default size has a size larger text to match.
  const segmentClass = cn('basis-auto px-3', size === 'default' ? 'text-[13px]' : 'text-xs');
  return (
    <ToggleGroup
      type="single"
      variant={chips ? 'default' : 'outline'}
      size={size}
      value={value}
      onValueChange={(next) => {
        // Radix reports an empty string when the pressed item was already on.
        if (next) onChange(next as T);
      }}
      aria-label={ariaLabel}
      className={cn('flex-wrap', chips && 'w-full gap-1', className)}
    >
      {options.map((option) => (
        <ToggleGroupItem
          key={option.value}
          value={option.value}
          // Segments start at their own label's width and share any room left:
          // equal shares of a fit-content bar cut into the longest label.
          className={chips ? CHIP_ITEM : segmentClass}
        >
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
