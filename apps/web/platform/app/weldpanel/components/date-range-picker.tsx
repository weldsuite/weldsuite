/**
 * Date range picker: presets and a custom from/to (both days included). Its
 * button is the toolbar's (`ToolbarSelectButton`), so it sits beside the other
 * toolbar choices looking the same.
 */

import { useState } from 'react';
import { Check } from 'lucide-react';
import { PANEL_DATE_PRESETS, type PanelDateRange } from '@weldsuite/app-api-client/schemas/weldpanel-query';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import { ToolbarSelectButton } from '@weldsuite/ui/components/toolbar-select';
import { cn } from '@weldsuite/ui/lib/utils';
import { useI18n } from '@/lib/i18n/provider';
import { isCustomRange, todayYmd } from '../lib/date-range';
import { formatDay } from '../lib/format';

interface DateRangePickerProps {
  value: PanelDateRange;
  onChange: (range: PanelDateRange) => void;
  /** Which edge of the button the menu lines up with: `end` for a picker at the right of a header. */
  align?: 'start' | 'end';
  className?: string;
}

export function DateRangePicker({ value, onChange, align = 'end', className }: Readonly<DateRangePickerProps>) {
  const { t, language } = useI18n();
  const tr = t.weldpanel.analytics.range;
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(isCustomRange(value) ? value.from : '');
  const [to, setTo] = useState(isCustomRange(value) ? value.to : '');
  const custom = isCustomRange(value);
  // Typed dates get past the inputs' `max`, so the future is checked here too.
  const today = todayYmd();
  const inFuture = from > today || to > today;
  const reversed = from !== '' && to !== '' && from > to;
  const valid = from !== '' && to !== '' && !reversed && !inFuture;
  const problem = (inFuture && tr.future) || (reversed && tr.invalid) || null;

  const label = custom ? `${formatDay(value.from, language)} – ${formatDay(value.to, language)}` : tr[value.preset];

  function choose(range: PanelDateRange) {
    onChange(range);
    setOpen(false);
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <ToolbarSelectButton className={className} aria-label={`${tr.label}: ${label}`}>
          {label}
        </ToolbarSelectButton>
      </PopoverTrigger>
      <PopoverContent align={align} className="w-72 p-1">
        {/* Headed like the toolbar's other menus (`ToolbarSelect`). */}
        <p className="px-2 py-1.5 text-xs text-muted-foreground">{tr.label}</p>
        <div className="-mx-1 my-1 h-px bg-border" />
        <ul className="grid gap-0.5" aria-label={tr.label}>
          {PANEL_DATE_PRESETS.map((preset) => {
            const active = !custom && value.preset === preset;
            return (
              <li key={preset}>
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => choose({ preset })}
                  className={cn('flex w-full items-center justify-between rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent', active && 'font-medium')}
                >
                  {tr[preset]}
                  {active && <Check className="size-4" />}
                </button>
              </li>
            );
          })}
        </ul>
        <div className="mt-2 grid gap-2 border-t px-2 pt-3">
          <p className={cn('text-sm', custom && 'font-medium')}>{tr.custom}</p>
          <div className="grid grid-cols-2 gap-2">
            <div className="grid gap-1">
              <Label htmlFor="weldpanel-range-from" className="text-xs text-muted-foreground">
                {tr.from}
              </Label>
              <Input id="weldpanel-range-from" type="date" value={from} max={to && to < today ? to : today} onChange={(event) => setFrom(event.target.value)} />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="weldpanel-range-to" className="text-xs text-muted-foreground">
                {tr.to}
              </Label>
              <Input id="weldpanel-range-to" type="date" value={to} min={from || undefined} max={today} onChange={(event) => setTo(event.target.value)} />
            </div>
          </div>
          {problem && (
            <p role="alert" className="text-xs text-destructive">
              {problem}
            </p>
          )}
          <Button type="button" size="sm" disabled={!valid} onClick={() => choose({ from, to })}>
            {tr.apply}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
