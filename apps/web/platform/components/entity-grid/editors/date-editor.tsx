
import React from 'react';
import { Calendar as CalendarPicker } from '@weldsuite/ui/components/calendar';
import { Button } from '@weldsuite/ui/components/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@weldsuite/ui/components/popover';
import { cn } from '@/lib/utils';
import { parseCalendarDay } from '@/lib/calendar-day';
import { DateEditorProps } from '../types';
import { formatDate } from '../utils/calculations';

export function DateEditor({
  value,
  onChange,
  onCommit,
}: Readonly<DateEditorProps>) {
  const dateValue = parseCalendarDay(value);
  const [open, setOpen] = React.useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" className="w-full h-full flex items-center justify-start px-0 cursor-pointer text-left">
          <span
            className={cn(
              'text-[14px] tabular-nums',
              dateValue
                ? 'text-foreground'
                : 'text-muted-foreground'
            )}
          >
            {dateValue ? formatDate(dateValue) : null}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto overflow-hidden p-0" align="start" sideOffset={9} alignOffset={-12} collisionPadding={12}>
        <CalendarPicker
          mode="single"
          selected={dateValue}
          captionLayout="dropdown"
          onSelect={(date) => {
            onChange?.(date || null);
            onCommit();
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
