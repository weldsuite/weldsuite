/**
 * "Last calculated ..." with the Recalculate now button. A manual run is
 * started with `POST /runs`; the newest run is polled until it is done, and the
 * plans reload when it finishes.
 */

import { RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { usePermissions } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { getLocale, getTranslations } from '@/lib/i18n';
import { createPreferredDateTime } from '@/lib/i18n/use-preferred-date-time';
import { useWorkspaceFormat } from '@/lib/weldbooks/workspace-format';
import { usePlanningRunStatus, useStartPlanningRun } from '@/hooks/queries/use-replenishment-queries';

export function RunStatus() {
  const t = getTranslations('weldstashReplenishment').run;
  const { dateTime } = createPreferredDateTime(useWorkspaceFormat(), getLocale());
  const { can } = usePermissions();
  const { latest, running } = usePlanningRunStatus();
  const start = useStartPlanningRun();

  const finished = latest?.status === 'done' ? latest.finishedAt : null;
  let text: string;
  if (running) text = t.running;
  else if (latest?.status === 'failed') text = t.failed.replace('{error}', latest.error ?? '');
  else if (finished) text = t.lastCalculated.replace('{when}', dateTime(finished));
  else text = t.never;

  const recalculate = async () => {
    try {
      await start.mutateAsync();
      toast.success(t.started);
    } catch (err) {
      toast.error((err as Error).message || t.startFailed);
    }
  };

  return (
    <div className="flex items-center gap-3">
      <span
        className={latest?.status === 'failed' && !running ? 'text-sm text-destructive' : 'text-sm text-muted-foreground'}
        role="status"
        aria-live="polite"
      >
        {text}
      </span>
      {can('inventory:manage') && (
        <Button size="sm" variant="outline" disabled={running || start.isPending} onClick={() => void recalculate()}>
          <RefreshCw className={`mr-1 size-4 ${running ? 'animate-spin' : ''}`} />
          {running ? t.calculating : t.recalculate}
        </Button>
      )}
    </div>
  );
}
