/**
 * A choice on a page's toolbar ("Last 12 months ▾", "Compared to the
 * previous period ▾"): an outline button showing what is picked, opening a
 * menu headed by what it picks. The WeldBooks and WeldPanel overviews pick
 * their period and comparison with it.
 *
 * `ToolbarSelectButton` is the button alone, for a choice whose menu needs
 * more than a list (a date range with its own from and to fields): put it in
 * a popover trigger and the toolbar still looks the same.
 */

import type { ComponentProps } from 'react';
import { ChevronDown } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { cn } from '@weldsuite/ui/lib/utils';

/** The toolbar button: what is picked, then a chevron. */
export function ToolbarSelectButton({ children, className, ...props }: ComponentProps<typeof Button>) {
  return (
    <Button type="button" variant="outline" size="sm" className={cn('max-w-full', className)} {...props}>
      <span className="truncate">{children}</span>
      <ChevronDown className="text-muted-foreground" aria-hidden />
    </Button>
  );
}

export interface ToolbarSelectOption<T extends string> {
  value: T;
  label: string;
}

export interface ToolbarSelectProps<T extends string> {
  /** What the menu picks ("Date range", "Compare to"): heads the menu and names the button. */
  label: string;
  value: T;
  options: ReadonlyArray<ToolbarSelectOption<T>>;
  onValueChange: (value: T) => void;
  /** The button's text when it says more than the option ("Compared to the previous period"); the option's label by default. */
  display?: string;
  /** Which edge of the button the menu lines up with. */
  align?: 'start' | 'end';
  className?: string;
}

export function ToolbarSelect<T extends string>({
  label,
  value,
  options,
  onValueChange,
  display,
  align = 'start',
  className,
}: Readonly<ToolbarSelectProps<T>>) {
  const text = display ?? options.find((option) => option.value === value)?.label ?? '';
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <ToolbarSelectButton aria-label={`${label}: ${text}`} className={className}>
          {text}
        </ToolbarSelectButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} className="min-w-44">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{label}</DropdownMenuLabel>
        <DropdownMenuSeparator />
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
