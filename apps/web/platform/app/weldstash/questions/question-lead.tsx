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
import { useStashFormat } from '../assistant/format';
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
  const amount = question.kind === 'count_difference' ? rememberAmount(question.value) : null;
  const remembering = (): Partial<AnswerStashQuestionInput> => {
    if (!remember || !canRemember) return {};
    return question.kind === 'count_difference' && amount !== null ? { remember: true, countValue: amount } : { remember: true };
  };

  const actions: LeadAction[] = [];
  if (canAnswer) {
    if (question.kind === 'count_difference') {
      const count = format.number(Math.abs(question.difference));
      actions.push(
        { label: fill(question.difference < 0 ? copy.countShort.yes : copy.countShort.yesExtra, { count }), onSelect: () => answer('write_off', remembering()) },
        { label: copy.countShort.again, plain: true, onSelect: () => answer('count_again') },
      );
    } else if (question.kind === 'expires_first') {
      actions.push(
        { label: copy.expiry.yes, onSelect: () => answer('oldest_first', remembering()) },
        { label: copy.expiry.no, plain: true, onSelect: () => answer('leave') },
      );
    } else if (question.kind === 'parcel_still') {
      actions.push(
        { label: copy.parcel.wait, onSelect: () => answer('wait') },
        { label: copy.parcel.handled, plain: true, onSelect: () => answer('handled') },
      );
    } else {
      actions.push(
        { label: copy.late.wait, onSelect: () => answer('wait') },
        { label: copy.late.handled, plain: true, onSelect: () => answer('handled') },
      );
    }
  }

  const write = (to: 'customer' | 'carrier' | 'supplier') =>
    draft.mutate(
      { id: question.id, input: { to, locale: language } },
      { onSuccess: setMessage, onError: () => toast.error(copy.message.failed) },
    );
  const writers: Array<'customer' | 'carrier' | 'supplier'> =
    question.kind === 'parcel_still' ? ['customer', 'carrier'] : question.kind === 'late_delivery' ? ['supplier'] : [];

  const say = (text: string) =>
    read.mutate(
      { id: question.id, input: { text, locale: language } },
      { onSuccess: (result) => setReading({ reading: result, said: text }), onError: () => toast.error(copy.answerFailed) },
    );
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
          {canRemember && canAnswer && (question.kind === 'expires_first' || amount !== null) ? (
            <label className="flex items-center gap-2.5 pointer-coarse:min-h-11">
              <Checkbox checked={remember} onCheckedChange={(value) => setRemember(value === true)} />
              {question.kind === 'count_difference'
                ? fill(copy.countShort.remember, { amount: format.money(amount!, question.currency) })
                : copy.expiry.remember}
            </label>
          ) : null}
          {question.kind === 'late_delivery' && canAnswer ? (
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (date) answer('new_date', { date });
              }}
            >
              <label className="flex items-center gap-2">
                {copy.late.newDateLabel}
                <Input type="date" required value={date} min={new Date().toLocaleDateString('en-CA')} onChange={(event) => setDate(event.target.value)} className="h-8 w-40" />
              </label>
              <Button type="submit" variant="outline" size="sm">
                {copy.late.newDate}
              </Button>
            </form>
          ) : null}
          {question.kind === 'parcel_still' && question.trackingUrl ? (
            <a href={question.trackingUrl} target="_blank" rel="noreferrer" className="inline-block underline underline-offset-4">
              {copy.parcel.track}
            </a>
          ) : null}
          {ai && writers.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {writers.map((to) => (
                <Button key={to} variant="ghost" size="sm" disabled={draft.isPending} onClick={() => write(to)}>
                  {copy.message[to]}
                </Button>
              ))}
            </div>
          ) : null}
          <div role="status">
            {read.isPending ? <span className="animate-pulse text-muted-foreground">{copy.reading}</span> : null}
            {reading ? (
              <div className="space-y-2 rounded-xl bg-accent p-3">
                <p>{reading.reading.reply}</p>
                {proposed ? (
                  <p className="font-medium">{fill(copy.readAs, { answer: copy.answered[proposed.how] })}</p>
                ) : (
                  <p className="text-muted-foreground">{copy.readNothing}</p>
                )}
                <div className="flex flex-wrap gap-2">
                  {proposed ? (
                    <Button
                      size="sm"
                      onClick={() => {
                        setReading(null);
                        onAnswer(question, { ...proposed, ...(proposed.how === 'write_off' || proposed.how === 'oldest_first' ? remembering() : {}) });
                      }}
                    >
                      {copy.press}
                    </Button>
                  ) : null}
                  <Button size="sm" variant="ghost" onClick={() => setReading(null)}>
                    {copy.notThat}
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </LeadIsland>
      {message ? <MessageDialog draft={message} onClose={() => setMessage(null)} /> : null}
    </>
  );
}
