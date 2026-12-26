import { Bell } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { FOLLOW_UP_DAYS, daysText } from '../lib/follow-up';

const NONE = 'none';

/** The compose button that asks for a reminder when nobody replies in time. */
export function FollowUpPicker({
  days,
  onDaysChange,
  className,
  iconClassName,
  testId = 'compose-follow-up-btn',
}: Readonly<{
  /** Days without a reply; null for no reminder. */
  days: number | null;
  onDaysChange: (days: number | null) => void;
  className?: string;
  iconClassName?: string;
  testId?: string;
}>) {
  const { t } = useI18n();
  const strings = t.mail.followUp;
  const label = days === null ? strings.set : daysText(days, strings.activeOneDay, strings.activeDays);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={cn(className, days !== null && 'bg-muted text-foreground')}
          title={label}
          aria-label={label}
          data-testid={testId}
        >
          <Bell className={cn('h-4 w-4', iconClassName)} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="w-60">
        <DropdownMenuLabel>{strings.set}</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={days === null ? NONE : String(days)}
          onValueChange={(value) => onDaysChange(value === NONE ? null : Number(value))}
        >
          <DropdownMenuRadioItem value={NONE}>{strings.none}</DropdownMenuRadioItem>
          {FOLLOW_UP_DAYS.map((n) => (
            <DropdownMenuRadioItem key={n} value={String(n)}>
              {daysText(n, strings.afterOneDay, strings.afterDays)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
