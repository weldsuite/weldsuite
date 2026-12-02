/**
 * The title of a chart's headline figure that picks what the chart shows
 * ("Revenue ▾", "Visitors ▾"): the metric's name with a chevron, opening a
 * menu of the metrics. Give it to a `FigureRow` item as its `label`.
 */

import { ChevronDown } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { cn } from '@weldsuite/ui/lib/utils';

export interface MetricPickerProps<T extends string> {
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T;
  onValueChange: (value: T) => void;
  className?: string;
}

export function MetricPicker<T extends string>({ options, value, onValueChange, className }: Readonly<MetricPickerProps<T>>) {
  const current = options.find((option) => option.value === value);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn('flex items-center gap-1 text-sm font-medium outline-none hover:text-foreground/80', className)}
      >
        {current?.label}
        <ChevronDown className="size-3.5 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuRadioGroup value={value} onValueChange={(next) => onValueChange(next as T)}>
          {options.map((option) => (
            <DropdownMenuRadioItem key={option.value} value={option.value}>
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
