import { Layers } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { AppIcon } from '@/components/app-icon';
import { cn } from '@/lib/utils';
import { useWork } from './work-context';
import { WORK_APP } from './work-item';
import { getWorkStrings, workName, workSummary } from './work-text';

/** Everything this chat showed, to open again: a button in the chat's header, gone while there is nothing. */
export function WorkListButton({ className }: Readonly<{ className?: string }>) {
  const t = getWorkStrings();
  const work = useWork();
  if (!work || work.items.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className={cn('h-8 gap-1.5 px-2 text-xs', className)} title={t.listTitle}>
          <Layers className="size-4" />
          <span>{t.list}</span>
          <span className="text-muted-foreground">{work.items.length}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[300px]">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{t.listTitle}</DropdownMenuLabel>
        {work.items.map((item) => (
          <DropdownMenuItem key={`${item.kind}:${item.id}`} className="gap-2.5 py-2" onSelect={() => work.show(item)}>
            <span aria-hidden="true" className="shrink-0">
              <AppIcon icon={WORK_APP[item.kind].code} className="size-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-medium">{workName(item)}</span>
              <span className="block truncate text-xs text-muted-foreground">{workSummary(item)}</span>
            </span>
            {work.isShowing(item) && <span className="shrink-0 text-xs font-medium text-agent-ink">{t.showing}</span>}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
