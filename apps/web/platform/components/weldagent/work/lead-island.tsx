import { useState, type FormEvent, type ReactNode } from 'react';
import { ArrowUp, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { AppIcon } from '@/components/app-icon';
import { cn } from '@/lib/utils';
import { fill } from '../visuals/fill';
import { getWorkStrings } from './work-text';

export interface LeadAction {
  label: string;
  onSelect: () => void;
  /** Why it cannot be done yet; the button is off and the reason is under the buttons. */
  blocked?: string;
  /** One of several equal answers: the first of them is not the main one. */
  plain?: boolean;
}

export interface LeadSteps {
  /** From 0. */
  index: number;
  total: number;
  onGo: (index: number) => void;
}

function actionVariant(action: LeadAction, index: number) {
  if (action.plain) return 'outline';
  return index === 0 ? 'default' : 'ghost';
}

interface LeadIslandProps {
  headline: string;
  detail?: ReactNode;
  /** The first is the main one. */
  actions?: readonly LeadAction[];
  steps?: LeadSteps;
  busy?: boolean;
  /** Sends what the person types; without it there is no field. */
  onSay?: (text: string) => void;
  /** What the empty field says; the agent's own words by default. */
  sayPlaceholder?: string;
  /** Under the buttons: what the person fills in for one of them. */
  children?: ReactNode;
  className?: string;
  /** Starts folded on a phone, where the open card would cover the work it is about. */
  foldOnPhone?: boolean;
}

function Steps({ index, total, onGo }: Readonly<LeadSteps>) {
  const t = getWorkStrings();
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <span className="mr-1 text-xs tabular-nums text-muted-foreground">{fill(t.step, { step: index + 1, total })}</span>
      <Button variant="ghost" size="icon" className="size-8" disabled={index === 0} onClick={() => onGo(index - 1)} aria-label={t.previous}>
        <ChevronLeft className="size-4" />
      </Button>
      <Button variant="ghost" size="icon" className="size-8" disabled={index >= total - 1} onClick={() => onGo(index + 1)} aria-label={t.next}>
        <ChevronRight className="size-4" />
      </Button>
    </div>
  );
}

function SayField({ busy, placeholder, onSay }: Readonly<{ busy: boolean; placeholder?: string; onSay: (text: string) => void }>) {
  const t = getWorkStrings();
  const [text, setText] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy || !text.trim()) return;
    onSay(text.trim());
    setText('');
  };
  return (
    <form onSubmit={submit} className="flex items-center gap-1.5 rounded-xl bg-accent p-1">
      <input
        value={text}
        onChange={(event) => setText(event.target.value)}
        aria-label={t.say}
        placeholder={placeholder ?? t.sayPlaceholder}
        className="h-8 min-w-0 flex-1 bg-transparent px-2.5 text-sm outline-none placeholder:text-muted-foreground"
      />
      <Button type="submit" size="icon" variant="outline" className="size-8 rounded-lg" disabled={busy || !text.trim()} aria-label={t.send}>
        <ArrowUp className="size-4" />
      </Button>
    </form>
  );
}

/**
 * The agent over its work: what it found, the place it is showing, what the
 * person can decide now, and a field to say something else. Folds away to its
 * headline, so nothing in the work stays covered.
 */
export function LeadIsland({ headline, detail, actions = [], steps, busy = false, onSay, sayPlaceholder, children, className, foldOnPhone = false }: Readonly<LeadIslandProps>) {
  const t = getWorkStrings();
  const [folded, setFolded] = useState(() => foldOnPhone && globalThis.matchMedia?.('(max-width: 767px)').matches === true);
  const blocked = actions.find((action) => action.blocked)?.blocked;
  const say = busy ? t.busy : headline;

  if (folded) {
    return (
      <button
        type="button"
        onClick={() => setFolded(false)}
        aria-expanded={false}
        className={cn('flex max-w-[calc(100%-32px)] items-center gap-2 rounded-full border bg-popover py-2 pl-2.5 pr-4 text-sm font-medium shadow-lg', className)}
      >
        <span aria-hidden="true" className="shrink-0">
          <AppIcon icon="weldagent" className="size-5" />
        </span>
        <span className="truncate">{say}</span>
      </button>
    );
  }
  return (
    <section
      aria-label={t.leading}
      data-testid="work-lead"
      className={cn('w-[min(640px,calc(100%-32px))] rounded-[20px] border bg-popover p-3 pt-4 text-popover-foreground shadow-xl', className)}
    >
      <div className="flex gap-3 px-2">
        <span aria-hidden="true" className="shrink-0">
          <AppIcon icon="weldagent" className="size-[26px]" />
        </span>
        <div aria-live="polite" className="min-w-0 flex-1">
          <p className={cn('text-[17px] font-medium leading-snug', busy && 'animate-pulse')}>{say}</p>
          {!busy && detail && <p className="mt-0.5 text-sm leading-normal text-muted-foreground">{detail}</p>}
        </div>
        <Button variant="ghost" size="icon" className="-mr-1 -mt-1.5 size-8 shrink-0 text-muted-foreground" onClick={() => setFolded(true)} aria-label={t.fold} title={t.fold}>
          <ChevronDown className="size-4" />
        </Button>
      </div>
      {!busy && (actions.length > 0 || steps) && (
        <div className="flex flex-wrap items-center gap-1.5 pl-[46px] pr-1 pt-3.5">
          {actions.map((action, i) => (
            <Button
              key={action.label}
              variant={actionVariant(action, i)}
              className="h-9 max-w-full rounded-[10px]"
              disabled={!!action.blocked}
              onClick={action.onSelect}
            >
              <span className="truncate">{action.label}</span>
            </Button>
          ))}
          {steps && steps.total > 1 && (
            <div className="ml-auto">
              <Steps {...steps} />
            </div>
          )}
          {blocked && <p className="w-full text-xs text-muted-foreground">{blocked}</p>}
        </div>
      )}
      {!busy && children && <div className="px-2 pt-3.5 sm:pl-[46px]">{children}</div>}
      {onSay && (
        <div className="pt-3">
          <SayField busy={busy} placeholder={sayPlaceholder} onSay={onSay} />
        </div>
      )}
    </section>
  );
}
