import type { ComponentType } from 'react';
import {
  BellOff,
  CalendarClock,
  Check,
  Ellipsis,
  ExternalLink,
  FileWarning,
  Filter,
  Frown,
  Hourglass,
  ListPlus,
  Mail,
  MessageSquareReply,
  Phone,
  PhoneOff,
  Signature,
  TrendingDown,
  TrendingUp,
  Undo2,
  X,
} from 'lucide-react';
import type { CrmSignal, CrmSignalAction } from '@weldsuite/app-api-client/schemas/crm-signals';
import { Button } from '@weldsuite/ui/components/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { fillTemplate } from '@weldsuite/ui/lib/ui-text';
import { formatDistanceToNowLocalized, formatLocalized } from '@/lib/i18n/date-locale';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import {
  companyPath,
  personPath,
  signalContact,
  signalCopy,
  signalLabel,
  signalName,
  signalQuestion,
  signalSentence,
  signalSourceLabel,
  signalSourcePath,
} from '../lib/signal-text';
import { SNOOZE_CHOICES, type SnoozeChoice } from '../lib/snooze';
import { signalPhone } from '../lib/use-signal-call';

const KIND_ICON: Record<CrmSignal['kind'], ComponentType<{ className?: string }>> = {
  invoice_overdue: FileWarning,
  sign_stalled: Signature,
  reply_interested: MessageSquareReply,
  support_unhappy: Frown,
  support_late: Hourglass,
  usage_up: TrendingUp,
  usage_down: TrendingDown,
  rule: Filter,
};

const ACTION_ICON: Record<CrmSignalAction, ComponentType<{ className?: string }>> = {
  email: Mail,
  task: ListPlus,
  call: Phone,
  open: ExternalLink,
};

const ACTIONS: readonly CrmSignalAction[] = ['email', 'call', 'task', 'open'];

/** The steps that can be taken for this signal, the suggested one first. */
export function stepsFor(signal: CrmSignal): CrmSignalAction[] {
  const possible = ACTIONS.filter((action) => {
    if (action === 'open') return signal.source.details !== null;
    if (!signal.canAct) return false;
    if (action === 'email') return signalContact(signal, 'email') !== null;
    if (action === 'call') return signalPhone(signal) !== null;
    return true;
  });
  const suggested = signal.suggestedAction;
  if (!suggested || !possible.includes(suggested)) return possible;
  return [suggested, ...possible.filter((action) => action !== suggested)];
}

export interface SignalRowProps {
  signal: CrmSignal;
  /** Who handled it, for the Done list. */
  handledByName?: string;
  /** While a change to this signal is being saved. */
  busy: boolean;
  onStep: (signal: CrmSignal, action: Exclude<CrmSignalAction, 'open'>) => void;
  onDone: (signal: CrmSignal) => void;
  onDismiss: (signal: CrmSignal) => void;
  /** They don't want their usage watched: no more usage signals about this person. */
  onMute: (signal: CrmSignal) => void;
  onSnooze: (signal: CrmSignal, choice: SnoozeChoice) => void;
  onPutBack: (signal: CrmSignal) => void;
}

/** One signal: who, what happened, and the step it suggests with the others behind a menu. */
export function SignalRow({ signal, handledByName, busy, onStep, onDone, onDismiss, onMute, onSnooze, onPutBack }: Readonly<SignalRowProps>) {
  const { t, language } = useI18n();
  const copy = signalCopy(t);
  const name = signalName(signal, copy);
  const KindIcon = KIND_ICON[signal.kind];
  const snoozed = signal.status === 'open' && signal.snoozedUntil !== null && Date.parse(signal.snoozedUntil) > Date.now();
  const waiting = signal.status === 'open' && !snoozed;
  const steps = stepsFor(signal);
  const [first, ...others] = steps;
  const doNotCall = signal.person?.doNotCall || signal.company?.doNotCall;
  const mutable = signal.source.type === 'panel_project' && signal.person !== null;
  const labelId = `crm-signal-${signal.id}`;

  let note = formatDistanceToNowLocalized(new Date(signal.raisedAt), { addSuffix: true });
  if (snoozed && signal.snoozedUntil) {
    note = fillTemplate(copy.snoozedUntil, { date: formatLocalized(new Date(signal.snoozedUntil), 'PP') });
  } else if (signal.handledAt) {
    const how = copy.handled[signal.status === 'dismissed' || signal.status === 'muted' ? signal.status : (signal.action ?? 'open')];
    const when = formatDistanceToNowLocalized(new Date(signal.handledAt), { addSuffix: true });
    note = `${fillTemplate(how, { name: handledByName ?? copy.handled.someone })} · ${when}`;
  }

  const labelOf = (action: CrmSignalAction) => (action === 'open' ? signalSourceLabel(signal, copy) : copy.actions[action]);

  const step = (action: CrmSignalAction, inMenu: boolean) => {
    const Icon = ACTION_ICON[action];
    const content = (
      <>
        <Icon />
        {labelOf(action)}
      </>
    );
    if (inMenu) {
      return action === 'open' ? (
        <DropdownMenuItem key={action} asChild>
          <Link href={signalSourcePath(signal)}>{content}</Link>
        </DropdownMenuItem>
      ) : (
        <DropdownMenuItem key={action} onSelect={() => onStep(signal, action)}>
          {content}
        </DropdownMenuItem>
      );
    }
    return action === 'open' ? (
      <Button asChild size="sm" variant="outline">
        <Link href={signalSourcePath(signal)}>{content}</Link>
      </Button>
    ) : (
      <Button size="sm" variant="outline" disabled={busy} onClick={() => onStep(signal, action)}>
        {content}
      </Button>
    );
  };

  return (
    <li
      aria-labelledby={labelId}
      className="flex flex-col gap-3 border-b px-4 py-3 last:border-b-0 sm:flex-row sm:items-center"
      data-testid="crm-signal"
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span aria-hidden="true" className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-muted">
          <KindIcon className="size-4 text-muted-foreground" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
            <span id={labelId} className="font-medium">
              {signal.person ? (
                <Link href={personPath(signal.person.id)} className="hover:underline">
                  {name}
                </Link>
              ) : (
                signal.company && (
                  <Link href={companyPath(signal.company.id)} className="hover:underline">
                    {name}
                  </Link>
                )
              )}
            </span>
            {signal.person && signal.company && (
              <Link href={companyPath(signal.company.id)} className="text-muted-foreground hover:underline">
                {signal.company.name}
              </Link>
            )}
            <span className="text-xs text-muted-foreground">{signalLabel(signal, copy)}</span>
          </p>
          <p className="text-sm">
            {signalSentence(signal, copy, language)}
            {waiting && <span className="font-medium"> {signalQuestion(signal, copy)}</span>}
          </p>
          <p className="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
            {note}
            {doNotCall && (
              <span className="inline-flex items-center gap-1">
                <PhoneOff aria-hidden="true" className="size-3" />
                {copy.doNotCall}
              </span>
            )}
          </p>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2 pl-11 sm:pl-0">
        {waiting && first && step(first, false)}
        {!waiting && signal.canAct && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => onPutBack(signal)}>
            <Undo2 />
            {copy.actions.putBack}
          </Button>
        )}
        {(waiting ? others.length > 0 || signal.canAct : signal.source.details !== null) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon" variant="ghost" className="size-8" disabled={busy} aria-label={`${copy.actions.more}: ${name}`}>
                <Ellipsis />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {(waiting ? others : steps.filter((action) => action === 'open')).map((action) => step(action, true))}
              {waiting && signal.canAct && (
                <>
                  {others.length > 0 && <DropdownMenuSeparator />}
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger>
                      <CalendarClock />
                      {copy.actions.snooze}
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent>
                      {SNOOZE_CHOICES.map((choice) => (
                        <DropdownMenuItem key={choice} onSelect={() => onSnooze(signal, choice)}>
                          {copy.actions[choice]}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                  <DropdownMenuItem onSelect={() => onDone(signal)}>
                    <Check />
                    {copy.actions.done}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => onDismiss(signal)}>
                    <X />
                    {copy.actions.dismiss}
                  </DropdownMenuItem>
                  {mutable && (
                    <DropdownMenuItem onSelect={() => onMute(signal)}>
                      <BellOff />
                      {copy.actions.mute}
                    </DropdownMenuItem>
                  )}
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </li>
  );
}
