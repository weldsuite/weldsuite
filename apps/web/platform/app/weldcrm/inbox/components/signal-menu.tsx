import { BellOff, CalendarClock, Check, Undo2, X } from 'lucide-react';
import type { CrmSignal } from '@weldsuite/app-api-client/schemas/crm-signals';
import {
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from '@weldsuite/ui/components/context-menu';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { ACTION_ICON, isMutable, isWaiting, opensInPanel, stepLabel, stepsFor, type SignalActions } from '../lib/signal-steps';
import { signalCopy } from '../lib/signal-text';
import { SNOOZE_CHOICES } from '../lib/snooze';

/** A row's right-click menu, as on WeldMail's messages: everything its page offers. */
export function SignalContextMenu({ signal, actions }: Readonly<{ signal: CrmSignal; actions: SignalActions }>) {
  const { t } = useI18n();
  const copy = signalCopy(t);
  const waiting = isWaiting(signal);
  const steps = stepsFor(signal).filter((action) => waiting || action === 'open');

  return (
    <>
      {steps.map((action) => {
        const Icon = ACTION_ICON[action];
        return action === 'open' ? (
          <ContextMenuItem key={action} asChild>
            <Link href={actions.sourceHref(signal)} replace={opensInPanel(signal)}>
              <Icon />
              {stepLabel(signal, action, copy)}
            </Link>
          </ContextMenuItem>
        ) : (
          <ContextMenuItem key={action} onSelect={() => actions.onStep(signal, action)}>
            <Icon />
            {stepLabel(signal, action, copy)}
          </ContextMenuItem>
        );
      })}
      {signal.canAct && steps.length > 0 && <ContextMenuSeparator />}
      {signal.canAct && !waiting && (
        <ContextMenuItem onSelect={() => actions.onPutBack(signal)}>
          <Undo2 />
          {copy.actions.putBack}
        </ContextMenuItem>
      )}
      {signal.canAct && waiting && (
        <>
          <ContextMenuSub>
            <ContextMenuSubTrigger>
              <CalendarClock className="mr-2 text-muted-foreground" />
              {copy.actions.snooze}
            </ContextMenuSubTrigger>
            <ContextMenuSubContent>
              {SNOOZE_CHOICES.map((choice) => (
                <ContextMenuItem key={choice} onSelect={() => actions.onSnooze(signal, choice)}>
                  {copy.actions[choice]}
                </ContextMenuItem>
              ))}
            </ContextMenuSubContent>
          </ContextMenuSub>
          <ContextMenuItem onSelect={() => actions.onDone(signal)}>
            <Check />
            {copy.actions.done}
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => actions.onDismiss(signal)}>
            <X />
            {copy.actions.dismiss}
          </ContextMenuItem>
          {isMutable(signal) && (
            <ContextMenuItem onSelect={() => actions.onMute(signal)}>
              <BellOff />
              {copy.actions.mute}
            </ContextMenuItem>
          )}
        </>
      )}
    </>
  );
}
