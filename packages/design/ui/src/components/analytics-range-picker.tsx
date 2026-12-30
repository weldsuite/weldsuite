'use client';

/**
 * The range control of an analytics page: one button that shows the current
 * range and opens a list of preset ranges plus "Custom range" (a calendar in
 * range mode, applied with a button), and, next to it, a "Compare with
 * previous period" switch.
 *
 * The presets come in as `{ value, label }` (the app supplies the translated
 * list). A custom range is the value `YYYY-MM-DD..YYYY-MM-DD`, both days
 * included. The component holds no text of its own: the fixed labels come from
 * `UiLabelsProvider` (`analyticsRangePicker`). Keyboard: the presets are
 * buttons in tab order, the calendar has the arrow-key grid of
 * `react-day-picker`, Escape closes the popover.
 */

import { useId, useState } from 'react';
import type { DateRange } from 'react-day-picker';
import { Calendar as CalendarIcon, Check, ChevronDown, ChevronLeft } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { Calendar } from '@weldsuite/ui/components/calendar';
import { Label } from '@weldsuite/ui/components/label';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import { Switch } from '@weldsuite/ui/components/switch';
import { useUiLabels } from '@weldsuite/ui/providers/ui-labels-provider';
import { cn } from '@weldsuite/ui/lib/utils';

export interface AnalyticsRangePreset {
  /** What goes into the `range` value (`last_30_days`). */
  value: string;
  /** As shown ("Last 30 days"). */
  label: string;
}

export interface AnalyticsRangePickerProps {
  /** A preset's value, or a custom range `YYYY-MM-DD..YYYY-MM-DD`. */
  value: string;
  onValueChange: (value: string) => void;
  presets: AnalyticsRangePreset[];
  /** Offers "Custom range" under the presets. Default true. */
  allowCustom?: boolean;
  /** Whether the previous period is compared; with `onCompareChange` it shows the switch. */
  compare?: boolean;
  onCompareChange?: (compare: boolean) => void;
  /** Days the calendar won't let a custom range reach (`{ after: today }`). */
  disabledDays?: React.ComponentProps<typeof Calendar>['disabled'];
  disabled?: boolean;
  /** `sm` next to the small buttons of a toolbar or header row. */
  size?: 'default' | 'sm';
  className?: string;
}

const CUSTOM_RANGE = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/;

/** `from..to` for a custom range. */
export function formatAnalyticsCustomRange(from: string, to: string): string {
  return `${from}..${to}`;
}

/** The two days of a custom range value, or `null` when `value` is a preset. */
export function parseAnalyticsCustomRange(value: string): { from: string; to: string } | null {
  const match = CUSTOM_RANGE.exec(value);
  return match ? { from: match[1] as string, to: match[2] as string } : null;
}

/** An ISO day as a local-midnight Date, for the calendar. */
function dayToDate(day: string): Date {
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number);
  return new Date(year, month - 1, date);
}

function dateToDay(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/** Two days as a range in the locale ("Dec 1 - 18, 2026"). */
function formatDays(locale: string, from: string, to: string): string {
  const options: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeZone: 'UTC' };
  const start = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  try {
    return new Intl.DateTimeFormat(locale, options).formatRange(start, end);
  } catch {
    return `${from} - ${to}`;
  }
}

export function AnalyticsRangePicker({
  value,
  onValueChange,
  presets,
  allowCustom = true,
  compare,
  onCompareChange,
  disabledDays,
  disabled,
  size = 'default',
  className,
}: Readonly<AnalyticsRangePickerProps>) {
  const { locale, analyticsRangePicker: labels } = useUiLabels();
  const compareId = useId();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<'presets' | 'calendar'>('presets');
  const [draft, setDraft] = useState<DateRange | undefined>();

  const custom = parseAnalyticsCustomRange(value);
  const preset = presets.find((item) => item.value === value);
  const current = custom ? formatDays(locale, custom.from, custom.to) : (preset?.label ?? value);

  const changeOpen = (next: boolean) => {
    setOpen(next);
    if (next) setView('presets');
  };

  const openCalendar = () => {
    setDraft(custom ? { from: dayToDate(custom.from), to: dayToDate(custom.to) } : undefined);
    setView('calendar');
  };

  const pick = (next: string) => {
    onValueChange(next);
    setOpen(false);
  };

  const apply = () => {
    if (!draft?.from) return;
    const from = dateToDay(draft.from);
    const to = dateToDay(draft.to ?? draft.from);
    pick(formatAnalyticsCustomRange(from, to <= from ? from : to));
  };

  return (
    <div className={cn('flex flex-wrap items-center gap-x-4 gap-y-2', className)}>
      <Popover open={open} onOpenChange={changeOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size={size}
            disabled={disabled}
            aria-label={`${labels.rangeLabel}: ${current}`}
            className="justify-start font-normal"
          >
            <CalendarIcon aria-hidden className="text-muted-foreground" />
            <span>{current}</span>
            <ChevronDown aria-hidden className="text-muted-foreground" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-auto max-w-[calc(100vw-2rem)] p-0">
          {view === 'presets' ? (
            <ul className="grid max-h-[min(24rem,var(--radix-popover-content-available-height))] min-w-48 gap-0.5 overflow-y-auto p-1">
              {presets.map((item) => (
                <li key={item.value}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-pressed={item.value === value}
                    className="w-full justify-between font-normal"
                    onClick={() => pick(item.value)}
                  >
                    <span>{item.label}</span>
                    {item.value === value && <Check aria-hidden />}
                  </Button>
                </li>
              ))}
              {allowCustom && (
                <li className="mt-0.5 border-t pt-0.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-pressed={custom !== null}
                    className="w-full justify-between font-normal"
                    onClick={openCalendar}
                  >
                    <span>{labels.custom}</span>
                    {custom && <Check aria-hidden />}
                  </Button>
                </li>
              )}
            </ul>
          ) : (
            <div>
              <Calendar
                mode="range"
                selected={draft}
                defaultMonth={draft?.from}
                onSelect={setDraft}
                disabled={disabledDays}
                autoFocus
              />
              <div className="flex items-center justify-between gap-2 border-t p-2">
                <Button type="button" variant="ghost" size="sm" onClick={() => setView('presets')}>
                  <ChevronLeft aria-hidden />
                  {labels.back}
                </Button>
                <p className="min-w-0 flex-1 truncate text-center text-xs text-muted-foreground">
                  {draft?.from
                    ? formatDays(locale, dateToDay(draft.from), dateToDay(draft.to ?? draft.from))
                    : labels.pickDays}
                </p>
                <Button type="button" size="sm" disabled={!draft?.from} onClick={apply}>
                  {labels.apply}
                </Button>
              </div>
            </div>
          )}
        </PopoverContent>
      </Popover>
      {onCompareChange && (
        <div className="flex items-center gap-2">
          <Switch id={compareId} checked={compare ?? false} onCheckedChange={onCompareChange} disabled={disabled} />
          <Label htmlFor={compareId} className="text-sm font-normal">
            {labels.compare}
          </Label>
        </div>
      )}
    </div>
  );
}
