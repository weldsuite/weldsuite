import { Button } from '@weldsuite/ui/components/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { useI18n } from '@/lib/i18n/provider';

export type RequestGrouping = 'none' | 'status' | 'sender';

/** "Group by" next to the Filter button: its label is the choice, or its own name while the list is not grouped. */
export function GroupByMenu({
  value,
  options,
  onChange,
}: Readonly<{ value: RequestGrouping; options: readonly RequestGrouping[]; onChange: (next: RequestGrouping) => void }>) {
  const { t } = useI18n();
  const th = t.weldsign.home;
  const labels: Record<RequestGrouping, string> = { none: th.groupBy.none, status: th.table.status, sender: th.filterSender };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="h-8 px-3 text-sm text-muted-foreground shadow-none">
          {value === 'none' ? th.groupBy.label : <><span className="sr-only">{th.groupBy.label} </span>{labels[value]}</>}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-48">
        <DropdownMenuRadioGroup value={value}>
          {options.map((option) => (
            <DropdownMenuRadioItem key={option} value={option} indicator="check" onSelect={() => onChange(option)}>
              {labels[option]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
