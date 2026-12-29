import type { ReactNode } from 'react';
import { BellOff, CalendarClock, Check, ChevronLeft, MoreVertical, PhoneOff, Undo2, X } from 'lucide-react';
import type { CrmSignal, CrmSignalAction } from '@weldsuite/app-api-client/schemas/crm-signals';
import { Button } from '@weldsuite/ui/components/button';
import { CloseDoneButtons } from '@weldsuite/ui/components/close-done-buttons';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { HeaderIconButton } from '@weldsuite/ui/components/header-icon-button';
import { MemberAvatar } from '@/components/member-avatar';
import { getAvatarColor } from '@/components/shared/conversation-list';
import { formatDistanceToNowLocalized, formatLocalized } from '@/lib/i18n/date-locale';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { handledNote, snoozedNote } from '../lib/conversation-items';
import { ACTION_ICON, isMutable, isWaiting, opensInPanel, stepLabel, stepsFor, type SignalActions } from '../lib/signal-steps';
import {
  companyPath,
  personPath,
  signalContact,
  signalCopy,
  signalLabel,
  signalName,
  signalQuestion,
  signalSentence,
} from '../lib/signal-text';
import { SNOOZE_CHOICES } from '../lib/snooze';

export interface SignalPageProps {
  signal: CrmSignal;
  actions: SignalActions;
  /** Who handled it, for the Done list. */
  handledByName?: string;
  /** While a change to this signal is being saved. */
  busy: boolean;
  onClose: () => void;
}

/**
 * An opened signal, laid out like WeldMail's message view: a header bar with
 * what kind it is, who it is about, what happened, and the steps under it.
 */
export function SignalPage({ signal, actions, handledByName, busy, onClose }: Readonly<SignalPageProps>) {
  const { t, language } = useI18n();
  const copy = signalCopy(t);
  const label = signalLabel(signal, copy);
  const waiting = isWaiting(signal);
  // An own rule without a step to suggest asks nothing.
  const question = waiting ? signalQuestion(signal, copy) : '';
  const when = signal.handledAt ?? signal.raisedAt;
  const note = handledNote(signal, copy, handledByName) ?? snoozedNote(signal, copy);
  // Someone who may only look has no step left when the record behind it is gone.
  const hasFooter = signal.canAct || signal.source.details !== null;

  return (
    <section
      aria-label={label}
      className="flex h-full min-w-0 flex-1 flex-col overflow-hidden bg-white dark:bg-background"
      data-testid="crm-signal-page"
    >
      <div className="flex h-[53px] flex-shrink-0 items-center justify-between border-b border-gray-200 px-3 dark:border-border md:px-4">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Button variant="ghost" size="icon" className="-ml-1 flex-shrink-0 md:hidden" onClick={onClose} aria-label={t.common.actions.back}>
            <ChevronLeft className="size-5 text-muted-foreground" />
          </Button>
          <CloseDoneButtons
            className="hidden md:flex"
            onClose={onClose}
            closeLabel={t.common.actions.close}
            onDone={() => actions.onDone(signal)}
            doneLabel={copy.actions.done}
            doneDisabled={busy || !waiting || !signal.canAct}
          />
          <h2 className="truncate text-sm font-semibold text-gray-900 dark:text-foreground md:ml-2 md:text-lg">{label}</h2>
        </div>
        {waiting && signal.canAct && <HeaderActions signal={signal} actions={actions} busy={busy} />}
      </div>

      <div className="flex-1 overflow-y-auto">
        <div className="flex items-center gap-3 px-3 pb-2 pt-5 md:px-4">
          <SignalAvatar signal={signal} name={signalName(signal, copy)} />
          <SignalHeading signal={signal} />
          <time dateTime={when} title={formatLocalized(new Date(when), 'PPpp')} className="flex-shrink-0 text-[12px] text-muted-foreground">
            {formatDistanceToNowLocalized(new Date(when), { addSuffix: true })}
          </time>
        </div>

        <div className="px-3 pb-6 pt-1 text-sm leading-relaxed text-gray-700 dark:text-foreground md:px-4">
          <p>{signalSentence(signal, copy, language)}</p>
          {question && <p className="font-medium">{question}</p>}
          {note && <p className="text-muted-foreground">{note}</p>}
          <SignalDetails signal={signal} />
        </div>
      </div>

      {/* Outside the scroll area, so the steps stay at the bottom of the page. */}
      {hasFooter && (
        <div className="flex flex-shrink-0 flex-wrap items-center gap-2 border-t border-gray-200 px-3 py-3 dark:border-border md:px-4">
          {waiting ? (
            <SignalSteps signal={signal} actions={actions} busy={busy} />
          ) : (
            <>
              {signal.canAct && (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => actions.onPutBack(signal)}>
                  <Undo2 />
                  {copy.actions.putBack}
                </Button>
              )}
              {signal.source.details !== null && <StepButton signal={signal} action="open" actions={actions} />}
            </>
          )}
        </div>
      )}
    </section>
  );
}

function SignalAvatar({ signal, name }: Readonly<{ signal: CrmSignal; name: string }>) {
  const about = signal.person ?? signal.company;
  return (
    <MemberAvatar
      name={name}
      email={signalContact(signal, 'email')}
      picture={about?.avatarUrl}
      maxInitials={1}
      className="size-[28px] flex-shrink-0 rounded-[calc(32%+1px)]"
      fallbackClassName="text-sm font-semibold text-white"
      fallbackStyle={{ backgroundColor: getAvatarColor(name) }}
    />
  );
}

/** Who it is about, with links to both records. */
function SignalHeading({ signal }: Readonly<{ signal: CrmSignal }>) {
  const { t } = useI18n();
  const { person, company } = signal;
  const nameClass = 'block truncate text-[14px] font-semibold leading-[18px] text-foreground';
  return (
    <div className="min-w-0 flex-1">
      {person || company ? (
        <Link href={person ? personPath(person.id) : companyPath(company!.id)} className={`${nameClass} hover:underline`}>
          {signalName(signal, signalCopy(t))}
        </Link>
      ) : (
        <span className={nameClass}>{signalName(signal, signalCopy(t))}</span>
      )}
      {person && company && (
        <Link href={companyPath(company.id)} className="block truncate text-[12px] leading-4 text-muted-foreground hover:underline">
          {company.name}
        </Link>
      )}
    </div>
  );
}

/** What the sentence leaves out: the subject behind it and how to reach them. */
function SignalDetails({ signal }: Readonly<{ signal: CrmSignal }>) {
  const { t } = useI18n();
  const copy = signalCopy(t);
  const doNotCall = signal.person?.doNotCall || signal.company?.doNotCall;
  const rows: Array<{ label: string; value: ReactNode }> = [];

  const subject = signal.source.details?.subject;
  if (subject) rows.push({ label: copy.subject, value: subject });
  const email = signalContact(signal, 'email');
  if (email) rows.push({ label: t.common.labels.email, value: email });
  const phone = signalContact(signal, 'phone');
  if (phone || doNotCall) {
    rows.push({
      label: t.common.labels.phone,
      value: (
        <span className="flex flex-wrap items-center gap-x-3">
          {phone}
          {doNotCall && (
            <span className="inline-flex items-center gap-1 text-muted-foreground">
              <PhoneOff aria-hidden="true" className="size-3.5" />
              {copy.doNotCall}
            </span>
          )}
        </span>
      ),
    });
  }
  if (rows.length === 0) return null;

  return (
    <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1">
      {rows.map(({ label, value }) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="min-w-0 break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The suggested step first, as the main button, then the other ones. */
function SignalSteps({ signal, actions, busy }: Readonly<{ signal: CrmSignal; actions: SignalActions; busy: boolean }>) {
  return stepsFor(signal).map((action, index) => (
    <StepButton key={action} signal={signal} action={action} primary={index === 0} busy={busy} actions={actions} />
  ));
}

function StepButton({
  signal,
  action,
  primary = false,
  busy = false,
  actions,
}: Readonly<{
  signal: CrmSignal;
  action: CrmSignalAction;
  primary?: boolean;
  busy?: boolean;
  actions: SignalActions;
}>) {
  const { t } = useI18n();
  const Icon = ACTION_ICON[action];
  const variant = primary ? 'default' : 'outline';
  const content = (
    <>
      <Icon />
      {stepLabel(signal, action, signalCopy(t))}
    </>
  );
  if (action === 'open') {
    return (
      <Button asChild size="sm" variant={variant}>
        <Link href={actions.sourceHref(signal)} replace={opensInPanel(signal)}>
          {content}
        </Link>
      </Button>
    );
  }
  return (
    <Button size="sm" variant={variant} disabled={busy} onClick={() => actions.onStep(signal, action)}>
      {content}
    </Button>
  );
}

/** Snooze, and the rest behind a menu, at the end of the header bar. */
function HeaderActions({ signal, actions, busy }: Readonly<{ signal: CrmSignal; actions: SignalActions; busy: boolean }>) {
  const { t } = useI18n();
  const copy = signalCopy(t);
  return (
    <div className="flex flex-shrink-0 items-center gap-0.5">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <HeaderIconButton label={copy.actions.snooze} disabled={busy}>
            <CalendarClock />
          </HeaderIconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {SNOOZE_CHOICES.map((choice) => (
            <DropdownMenuItem key={choice} onSelect={() => actions.onSnooze(signal, choice)}>
              {copy.actions[choice]}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <HeaderIconButton label={copy.actions.more} disabled={busy}>
            <MoreVertical />
          </HeaderIconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => actions.onDone(signal)}>
            <Check />
            {copy.actions.done}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => actions.onDismiss(signal)}>
            <X />
            {copy.actions.dismiss}
          </DropdownMenuItem>
          {isMutable(signal) && (
            <DropdownMenuItem onSelect={() => actions.onMute(signal)}>
              <BellOff />
              {copy.actions.mute}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
