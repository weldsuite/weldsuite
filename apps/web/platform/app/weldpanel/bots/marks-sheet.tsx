/** The visitors marked as bots, or as not bots, by hand, each with a button that takes the mark back. */

import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@weldsuite/ui/components/sheet';
import { useWeldPanelBotMarks } from '@/hooks/queries/use-weldpanel-queries';
import { useI18n } from '@/lib/i18n/provider';
import { formatDateTime } from '../lib/format';
import { useBotMark } from '../lib/use-bot-mark';

interface MarksSheetProps {
  projectId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function MarksSheet({ projectId, open, onOpenChange }: Readonly<MarksSheetProps>) {
  const { t } = useI18n();
  const tm = t.weldpanel.observe.bots.marks;
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="gap-0 overflow-y-auto overscroll-contain sm:max-w-md">
        <SheetHeader className="pr-10">
          <SheetTitle>{tm.title}</SheetTitle>
          <SheetDescription>{tm.description}</SheetDescription>
        </SheetHeader>
        <div className="px-4 pb-6">
          <Marks projectId={projectId} />
        </div>
      </SheetContent>
    </Sheet>
  );
}

function Marks({ projectId }: Readonly<{ projectId: string }>) {
  const { t, format, language } = useI18n();
  const tm = t.weldpanel.observe.bots.marks;
  const { data: marks, isError, refetch } = useWeldPanelBotMarks(projectId);
  const { mark, isPending } = useBotMark(projectId);

  if (isError) {
    return (
      <div className="space-y-3 text-sm" role="alert">
        <p>{tm.loadFailed}</p>
        <Button type="button" variant="outline" size="sm" onClick={() => void refetch()}>
          {t.weldpanel.retry}
        </Button>
      </div>
    );
  }
  if (!marks) return <div className="h-24 animate-pulse rounded-lg bg-muted" />;
  if (marks.length === 0) return <p className="text-sm text-muted-foreground">{tm.empty}</p>;
  return (
    <ul className="divide-y">
      {marks.map(({ id, bot, at }) => (
        <li key={id} className="flex items-center gap-3 py-3 text-sm">
          <div className="min-w-0 flex-1 space-y-1">
            <p className="truncate font-medium" title={id}>
              {id}
            </p>
            <p className="flex flex-wrap items-center gap-2 text-muted-foreground">
              <Badge variant={bot ? 'secondary' : 'outline'}>{bot ? tm.bot : tm.notBot}</Badge>
              {formatDateTime(at, language)}
            </p>
          </div>
          <Button type="button" variant="outline" size="sm" disabled={isPending} aria-label={format(tm.undoLabel, { id })} onClick={() => void mark(id, null)}>
            {tm.undo}
          </Button>
        </li>
      ))}
    </ul>
  );
}
