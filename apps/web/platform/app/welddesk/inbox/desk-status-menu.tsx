import { Phone } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { getTranslations } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { useDeskAssignment, useSetDeskAway } from '@/hooks/queries/use-desk-queries';
import {
  DeskTakeCallsMenuItems,
  takeCallsTone,
  useDeskTakeCalls,
} from '@/components/welddesk/phone/desk-take-calls';

function StatusDot({ away, className }: Readonly<{ away: boolean; className?: string }>) {
  return (
    <span
      aria-hidden
      className={cn('size-2 shrink-0 rounded-full', away ? 'bg-muted-foreground/50' : 'bg-emerald-500', className)}
    />
  );
}

/**
 * The agent's status above the inbox list, as one button: "Available / Away"
 * for teammates in the auto-assignment rotation (away means new conversations
 * skip you), and "Take calls" (the browser rings for phone calls) where
 * telephony is set up. The button shows the status, and a phone while calls
 * ring this browser; its menu changes both. Hidden when neither applies.
 */
export function DeskStatusMenu() {
  const t = getTranslations('deskInbox2').assignment;
  const tc = getTranslations('helpdesk').phone.takeCalls;
  const { data: assignment } = useDeskAssignment();
  const setAway = useSetDeskAway();
  const takeCalls = useDeskTakeCalls();
  const inRotation = !!assignment && assignment.mode !== 'off' && assignment.me.inRotation;
  if (!inRotation && !takeCalls.configured) return null;
  const away = inRotation && assignment.me.away;

  const changeAway = async (next: boolean) => {
    if (next === away) return;
    try {
      await setAway.mutateAsync(next);
      toast.success(next ? t.nowAway : t.nowAvailable);
    } catch {
      toast.error(t.awayError);
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          className="h-8 gap-1.5 px-2.5 text-sm shadow-none data-[state=open]:bg-accent"
          title={inRotation ? t.yourStatus : tc.hint}
          data-testid="desk-inbox-status"
        >
          {inRotation ? (
            <>
              <StatusDot away={away} />
              {away ? t.away : t.available}
              {takeCalls.on && (
                <>
                  <Phone className={cn('size-3.5', takeCallsTone(takeCalls.status))} aria-hidden />
                  <span className="sr-only">{tc.label}</span>
                </>
              )}
            </>
          ) : (
            <>
              <Phone
                className={cn('size-3.5', takeCalls.on ? takeCallsTone(takeCalls.status) : 'text-muted-foreground')}
                aria-hidden
              />
              {tc.label}
            </>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        {inRotation && (
          <DropdownMenuRadioGroup
            value={away ? 'away' : 'available'}
            onValueChange={(value) => void changeAway(value === 'away')}
          >
            <DropdownMenuRadioItem
              value="available"
              indicator="check"
              disabled={setAway.isPending}
              title={t.yourStatusAvailable}
              data-testid="desk-status-available"
            >
              <StatusDot away={false} />
              {t.available}
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem
              value="away"
              indicator="check"
              disabled={setAway.isPending}
              title={t.yourStatusAway}
              data-testid="desk-status-away"
            >
              <StatusDot away />
              {t.away}
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        )}
        {inRotation && takeCalls.configured && <DropdownMenuSeparator />}
        <DeskTakeCallsMenuItems takeCalls={takeCalls} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
