import type { ComponentType } from 'react';
import {
  FileWarning,
  Filter,
  Frown,
  Hourglass,
  ListPlus,
  Mail,
  MessageSquareReply,
  Phone,
  Signature,
  SquareArrowOutUpRight,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type { CrmSignal, CrmSignalAction } from '@weldsuite/app-api-client/schemas/crm-signals';
import { signalContact, signalSourceLabel, type SignalCopy } from './signal-text';
import type { SnoozeChoice } from './snooze';
import { signalPhone } from './use-signal-call';

type Icon = ComponentType<{ className?: string }>;

export const KIND_ICON: Record<CrmSignal['kind'], Icon> = {
  invoice_overdue: FileWarning,
  sign_stalled: Signature,
  reply_interested: MessageSquareReply,
  support_unhappy: Frown,
  support_late: Hourglass,
  usage_up: TrendingUp,
  usage_down: TrendingDown,
  rule: Filter,
};

export const ACTION_ICON: Record<CrmSignalAction, Icon> = {
  email: Mail,
  task: ListPlus,
  call: Phone,
  open: SquareArrowOutUpRight,
};

const ACTIONS: readonly CrmSignalAction[] = ['email', 'call', 'task', 'open'];

/** What a member can do with a signal, from its row's menu and from its page. */
export interface SignalActions {
  onStep: (signal: CrmSignal, action: Exclude<CrmSignalAction, 'open'>) => void;
  onDone: (signal: CrmSignal) => void;
  onDismiss: (signal: CrmSignal) => void;
  /** They don't want their usage watched: no more usage signals about this person. */
  onMute: (signal: CrmSignal) => void;
  onSnooze: (signal: CrmSignal, choice: SnoozeChoice) => void;
  onPutBack: (signal: CrmSignal) => void;
  /** Where "Open …" leads. */
  sourceHref: (signal: CrmSignal) => string;
}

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

export function stepLabel(signal: CrmSignal, action: CrmSignalAction, copy: SignalCopy): string {
  return action === 'open' ? signalSourceLabel(signal, copy) : copy.actions[action];
}

/** A deal opens in its panel over the Inbox: the same page, so no new entry for the Back button. */
export function opensInPanel(signal: CrmSignal): boolean {
  return signal.source.type === 'opportunity';
}

export function isSnoozed(signal: CrmSignal): boolean {
  return signal.status === 'open' && signal.snoozedUntil !== null && Date.parse(signal.snoozedUntil) > Date.now();
}

/** Still to do: not handled, and not hidden until later. */
export function isWaiting(signal: CrmSignal): boolean {
  return signal.status === 'open' && !isSnoozed(signal);
}

/** Usage signals about a person can be stopped for that person. */
export function isMutable(signal: CrmSignal): boolean {
  return signal.source.type === 'panel_project' && signal.person !== null;
}

/** Whether a row has a menu at all: someone who may only look has none when the record behind it is gone. */
export function hasSignalMenu(signal: CrmSignal): boolean {
  return signal.canAct || signal.source.details !== null;
}
