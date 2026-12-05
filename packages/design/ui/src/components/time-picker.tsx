import * as React from 'react';
import { Clock } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import { ScrollArea } from '@weldsuite/ui/components/scroll-area';
import { cn } from '@weldsuite/ui/lib/utils';
import { useUiLabels } from '@weldsuite/ui/providers/ui-labels-provider';

export interface TimePickerProps
  extends Omit<React.ComponentProps<typeof Button>, 'children' | 'onChange' | 'value'> {
  /** "HH:MM", 24-hour. */
  value?: string;
  onChange?: (value: string) => void;
  placeholder?: string;
  /** How the trigger and the hour list read: "2:30 PM" (12) or "14:30" (24). Defaults to 12. */
  hourCycle?: 12 | 24;
  /** Column headings of the picker; `UiLabels.timePicker` when left out. */
  hourLabel?: string;
  minuteLabel?: string;
  /**
   * For an optional time: while one is set, a Clear button under the columns
   * empties the field (`onChange('')`). Picking an hour or a minute can't.
   */
  clearable?: boolean;
  /** The Clear button's text; `UiLabels.timePicker.clear` when left out. */
  clearLabel?: string;
}

/** The locale's name for the half of the day `hour` falls in ("AM"/"PM" in US English). */
function dayPeriod(locale: string, hour: number): string {
  try {
    const parts = new Intl.DateTimeFormat(locale, { hour: 'numeric', hourCycle: 'h12' }).formatToParts(
      new Date(2000, 0, 1, hour),
    );
    const period = parts.find((part) => part.type === 'dayPeriod')?.value;
    if (period) return period;
  } catch {
    // An unknown locale tag: fall through to US English.
  }
  return hour >= 12 ? 'PM' : 'AM';
}

function hourText(hour: number, hourCycle: 12 | 24, locale: string): string {
  if (hourCycle === 24) return hour.toString().padStart(2, '0');
  return `${hour % 12 || 12} ${dayPeriod(locale, hour)}`;
}

/**
 * A time field: an outline button that opens an hour and a minute column.
 * Other props go to the button, so a form control can set its id and aria
 * attributes.
 */
export function TimePicker({
  value,
  onChange,
  placeholder: placeholderProp,
  hourCycle = 12,
  hourLabel: hourLabelProp,
  minuteLabel: minuteLabelProp,
  clearable,
  clearLabel: clearLabelProp,
  className,
  ...props
}: Readonly<TimePickerProps>) {
  const { timePicker: labels, locale } = useUiLabels();
  const placeholder = placeholderProp ?? labels.placeholder;
  const hourLabel = hourLabelProp ?? labels.hour;
  const minuteLabel = minuteLabelProp ?? labels.minute;
  const clearLabel = clearLabelProp ?? labels.clear;
  const [open, setOpen] = React.useState(false);
  const contentRef = React.useRef<HTMLDivElement>(null);

  // On open, bring the picked hour and minute into view in their columns
  // (only the columns scroll, never the page or a surrounding dialog).
  React.useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      contentRef.current?.querySelectorAll<HTMLElement>('[data-selected="true"]').forEach((option) => {
        const viewport = option.closest<HTMLElement>('[data-radix-scroll-area-viewport]');
        if (viewport) viewport.scrollTop = option.offsetTop - viewport.clientHeight / 2 + option.offsetHeight / 2;
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  // Parse the current value (format: "HH:MM")
  const [hours, minutes] = React.useMemo(() => {
    if (!value) return ['', ''];
    const [h, m] = value.split(':');
    return [h, m];
  }, [value]);

  const handleTimeSelect = (type: 'hours' | 'minutes', val: string) => {
    const newHours = type === 'hours' ? val : hours || '00';
    const newMinutes = type === 'minutes' ? val : minutes || '00';
    onChange?.(`${newHours}:${newMinutes}`);
  };

  const formatDisplayTime = () => {
    if (!value) return placeholder;
    const [h, m] = value.split(':');
    const hour = Number.parseInt(h ?? '0', 10);
    if (hourCycle === 24) return `${hour.toString().padStart(2, '0')}:${m}`;
    const hour12 = hour % 12 || 12;
    return `${hour12}:${m} ${dayPeriod(locale, hour)}`;
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          {...props}
          className={cn(
            'w-full justify-start text-left font-normal h-9',
            !value && 'text-muted-foreground',
            className,
          )}
        >
          <Clock className="mr-1 h-3.5 w-3.5" />
          {formatDisplayTime()}
        </Button>
      </PopoverTrigger>
      <PopoverContent ref={contentRef} className="w-auto p-0" align="start">
        <div className="flex">
          {/* Hours */}
          <ScrollArea className={cn('h-60 border-r', hourCycle === 12 ? 'w-24' : 'w-20')}>
            <div className="p-2">
              <div className="text-xs font-medium text-muted-foreground mb-2 px-2">{hourLabel}</div>
              {Array.from({ length: 24 }, (_, i) => i).map((hour) => {
                const hh = hour.toString().padStart(2, '0');
                return (
                  <Button
                    key={hh}
                    type="button"
                    variant={hours === hh ? 'default' : 'ghost'}
                    data-selected={hours === hh}
                    className="w-full justify-center h-8 mb-1"
                    onClick={() => handleTimeSelect('hours', hh)}
                  >
                    {hourText(hour, hourCycle, locale)}
                  </Button>
                );
              })}
            </div>
          </ScrollArea>
          {/* Minutes */}
          <ScrollArea className="h-60 w-20">
            <div className="p-2">
              <div className="text-xs font-medium text-muted-foreground mb-2 px-2">{minuteLabel}</div>
              {Array.from({ length: 60 }, (_, i) => i.toString().padStart(2, '0')).map((minute) => (
                <Button
                  key={minute}
                  type="button"
                  variant={minutes === minute ? 'default' : 'ghost'}
                  data-selected={minutes === minute}
                  className="w-full justify-center h-8 mb-1"
                  onClick={() => handleTimeSelect('minutes', minute)}
                >
                  {minute}
                </Button>
              ))}
            </div>
          </ScrollArea>
        </div>
        {clearable && value && (
          <div className="border-t p-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="w-full"
              onClick={() => {
                onChange?.('');
                // Closing hands focus back to the field.
                setOpen(false);
              }}
            >
              {clearLabel}
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
