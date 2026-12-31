/**
 * The question that is up, in the island over the list: the answers as buttons,
 * "next time without asking", and the person's own words (AI), which are only
 * read back and wait for a press.
 */
import { useState } from 'react';
import { toast } from 'sonner';
import { usePermissions } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { Input } from '@weldsuite/ui/components/input';
import type { AssistantReading } from '@weldsuite/app-api-client/schemas/app-assistant';
import type {
  AnswerStashQuestionInput,
  MessageDraft,
  StashAnswerHow,
  StashQuestion,
  StashReading,
} from '@weldsuite/app-api-client/schemas/stash-assistant';
import { fill } from '@/components/weldagent/visuals/fill';
import { LeadIsland, type LeadAction, type LeadSteps } from '@/components/weldagent/work/lead-island';
import {
  isStashAssistantAiAvailable,
  useReadStashAnswer,
  useStashMessageDraft,
} from '@/hooks/queries/use-stash-assistant-queries';
import { useI18n } from '@/lib/i18n/provider';
import type { TranslationsType } from '@/lib/i18n/types';
import { useStashFormat, type StashFormat } from '../assistant/format';
import { questionText } from '../assistant/question-text';
import { MessageDialog } from './message-dialog';

/** The amounts "without asking me" may offer; the first that covers this difference. */
const REMEMBER_AMOUNTS = [10, 25, 50, 100, 250, 500, 1000];

export function rememberAmount(value: number | null): number | null {
  if (value === null) return null;
  return REMEMBER_AMOUNTS.find((amount) => amount >= Math.abs(value)) ?? null;
}

function readInput(reading: AssistantReading<StashAnswerHow>, said: string): AnswerStashQuestionInput | null {
  if (!reading.how) return null;
  const date = typeof reading.params.date === 'string' ? reading.params.date : undefined;
  return { how: reading.how, note: said, ...(date ? { date } : {}) };
}

type Copy = TranslationsType['weldstashAssistant']['questions'];
type Recipient = 'customer' | 'carrier' | 'supplier';

/** Whom a message about a question can be written to. */
const WRITERS: Partial<Record<StashQuestion['kind'], readonly Recipient[]>> = {
  parcel_still: ['customer', 'carrier'],
  late_delivery: ['supplier'],
};

/** The answers that can be given without asking next time. */
const REMEMBERED: readonly StashAnswerHow[] = ['write_off', 'oldest_first'];

/** Up to what amount a count like this one may be booked without asking. */
function amountFor(question: StashQuestion): number | null {
  return question.kind === 'count_difference' ? rememberAmount(question.value) : null;
}

/** What "without asking me" would cover for this question; `null` when it cannot be offered. */
function rememberText(question: StashQuestion, copy: Copy, format: StashFormat): string | null {
  if (question.kind === 'expires_first') return copy.expiry.remember;
  const amount = amountFor(question);
  if (question.kind !== 'count_difference' || amount === null) return null;
  return fill(copy.countShort.remember, { amount: format.money(amount, question.currency) });
}

/** The answers to a question, as the island's buttons. */
function answersTo(
  question: StashQuestion,
  copy: Copy,
  format: StashFormat,
  answer: (how: StashAnswerHow, extra?: Partial<AnswerStashQuestionInput>) => void,
  remembering: () => Partial<AnswerStashQuestionInput>,
): LeadAction[] {
  switch (question.kind) {
    case 'count_difference': {
      const count = format.number(Math.abs(question.difference));
      return [
        { label: fill(question.difference < 0 ? copy.countShort.yes : copy.countShort.yesExtra, { count }), onSelect: () => answer('write_off', remembering()) },
        { label: copy.countShort.again, plain: true, onSelect: () => answer('count_again') },
      ];
    }
    case 'expires_first':
      return [
        { label: copy.expiry.yes, onSelect: () => answer('oldest_first', remembering()) },
        { label: copy.expiry.no, plain: true, onSelect: () => answer('leave') },
      ];
    case 'parcel_still':
      return [
        { label: copy.parcel.wait, onSelect: () => answer('wait') },
        { label: copy.parcel.handled, plain: true, onSelect: () => answer('handled') },
      ];
    default:
      return [
        { label: copy.late.wait, onSelect: () => answer('wait') },
        { label: copy.late.handled, plain: true, onSelect: () => answer('handled') },
      ];
  }
}

/** The new day a late delivery is expected on. */
function NewDate({ value, onChange, onSubmit }: Readonly<{ value: string; onChange: (value: string) => void; onSubmit: () => void }>) {
  const copy = useI18n().t.weldstashAssistant.questions;
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (value) onSubmit();
      }}
    >
      <label className="flex items-center gap-2">
        {copy.late.newDateLabel}
        <Input type="date" required value={value} min={new Date().toLocaleDateString('en-CA')} onChange={(event) => onChange(event.target.value)} className="h-8 w-40" />
      </label>
      <Button type="submit" variant="outline" size="sm">
        {copy.late.newDate}
      </Button>
    </form>
  );
}

/** Letting the assistant write to the people a question is about. */
function Writers({ recipients, busy, onWrite }: Readonly<{ recipients: readonly Recipient[]; busy: boolean; onWrite: (to: Recipient) => void }>) {
  const copy = useI18n().t.weldstashAssistant.questions;
  if (recipients.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {recipients.map((to) => (
        <Button key={to} variant="ghost" size="sm" disabled={busy} onClick={() => onWrite(to)}>
          {copy.message[to]}
        </Button>
      ))}
    </div>
  );
}

/** Their own words read back, waiting for a press. */
function ReadBack({
  reply,
  proposed,
  onDo,
  onDismiss,
}: Readonly<{
  reply: string;
  proposed: AnswerStashQuestionInput | null;
  onDo: (input: AnswerStashQuestionInput) => void;
  onDismiss: () => void;
}>) {
  const copy = useI18n().t.weldstashAssistant.questions;
  return (
    <div className="space-y-2 rounded-xl bg-accent p-3">
      <p>{reply}</p>
      {proposed ? (
        <p className="font-medium">{fill(copy.readAs, { answer: copy.answered[proposed.how] })}</p>
      ) : (
        <p className="text-muted-foreground">{copy.readNothing}</p>
      )}
      <div className="flex flex-wrap gap-2">
        {proposed ? (
          <Button size="sm" onClick={() => onDo(proposed)}>
            {copy.press}
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" onClick={onDismiss}>
          {copy.notThat}
        </Button>
      </div>
    </div>
  );
}

export function QuestionLead({
  question,
  steps,
  busy,
  onAnswer,
}: Readonly<{
  question: StashQuestion;
  steps: LeadSteps;
  busy: boolean;
  onAnswer: (question: StashQuestion, input: AnswerStashQuestionInput) => void;
}>) {
  const { t, language } = useI18n();
  const copy = t.weldstashAssistant.questions;
  const format = useStashFormat();
  const { can } = usePermissions();
  const canAnswer = can('inventory:update');
  const canRemember = can('inventory:manage');
  const ai = isStashAssistantAiAvailable();
  const read = useReadStashAnswer();
  const draft = useStashMessageDraft();
  const [remember, setRemember] = useState(false);
  const [date, setDate] = useState('');
  const [reading, setReading] = useState<{ reading: StashReading; said: string } | null>(null);
  const [message, setMessage] = useState<MessageDraft | null>(null);
  const { title, detail } = questionText(question, copy, format);

  const answer = (how: StashAnswerHow, extra: Partial<AnswerStashQuestionInput> = {}) => onAnswer(question, { how, ...extra });
  const amount = amountFor(question);
  const rememberLabel = rememberText(question, copy, format);
  const remembering = (): Partial<AnswerStashQuestionInput> => {
    if (!remember || !canRemember) return {};
    return amount !== null ? { remember: true, countValue: amount } : { remember: true };
  };

  const actions = canAnswer ? answersTo(question, copy, format, answer, remembering) : [];

  const write = (to: Recipient) =>
    draft.mutate(
      { id: question.id, input: { to, locale: language } },
      { onSuccess: setMessage, onError: () => toast.error(copy.message.failed) },
    );

  const say = (text: string) =>
    read.mutate(
      { id: question.id, input: { text, locale: language } },
      { onSuccess: (result) => setReading({ reading: result, said: text }), onError: () => toast.error(copy.answerFailed) },
    );
  const answerAsRead = (input: AnswerStashQuestionInput) => {
    setReading(null);
    onAnswer(question, { ...input, ...(REMEMBERED.includes(input.how) ? remembering() : {}) });
  };
  const proposed = reading ? readInput(reading.reading, reading.said) : null;
  const sayPlaceholder = {
    count_difference: copy.countShort.say,
    expires_first: copy.expiry.say,
    parcel_still: copy.parcel.say,
    late_delivery: copy.late.say,
  }[question.kind];

  return (
    <>
      <LeadIsland
        key={question.id}
        headline={title}
        detail={canAnswer ? detail : `${detail} ${copy.dontAllow}`}
        actions={actions}
        steps={steps}
        busy={busy}
        onSay={ai && canAnswer ? say : undefined}
        sayPlaceholder={sayPlaceholder}
      >
        <div className="space-y-2.5 text-sm">
          {canRemember && canAnswer && rememberLabel ? (
            <label className="flex items-center gap-2.5 pointer-coarse:min-h-11">
              <Checkbox checked={remember} onCheckedChange={(value) => setRemember(value === true)} />
              {rememberLabel}
            </label>
          ) : null}
          {question.kind === 'late_delivery' && canAnswer ? (
            <NewDate value={date} onChange={setDate} onSubmit={() => answer('new_date', { date })} />
          ) : null}
          {question.kind === 'parcel_still' && question.trackingUrl ? (
            <a href={question.trackingUrl} target="_blank" rel="noreferrer" className="inline-block underline underline-offset-4">
              {copy.parcel.track}
            </a>
          ) : null}
          {ai ? <Writers recipients={WRITERS[question.kind] ?? []} busy={draft.isPending} onWrite={write} /> : null}
          <div role="status">
            {read.isPending ? <span className="animate-pulse text-muted-foreground">{copy.reading}</span> : null}
            {reading ? (
              <ReadBack
                reply={reading.reading.reply}
                proposed={proposed}
                onDo={answerAsRead}
                onDismiss={() => setReading(null)}
              />
            ) : null}
          </div>
        </div>
      </LeadIsland>
      {message ? <MessageDialog draft={message} onClose={() => setMessage(null)} /> : null}
    </>
  );
}
