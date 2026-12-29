/**
 * The card under a question about a bank payment, in WeldChat: the payment and
 * the likely answers as buttons (edition features `books-questions` and
 * `books-assistant`). One tap books it for who may work on the bank. Somebody
 * who may only look gives the answer as a reply, and it waits on Today of who
 * asked.
 */
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Camera, Landmark } from 'lucide-react';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import {
  bookedText,
  categoryInput,
  counterparty,
  fill,
  isMoneyIn,
  yesInput,
  yesLabel,
} from '@/app/weldbooks/today/question-model';
import {
  isBooksAssistantAvailable,
  useAnswerQuestion,
  useAssistantQuestion,
  useUndoAnswer,
} from '@/hooks/queries/use-weldbooks-assistant-queries';
import { invalidateAfterQuestion, isQuestionsAvailable } from '@/hooks/queries/use-weldbooks-questions-queries';
import { useChannel, useSendMessage } from '@/hooks/queries/use-weldchat-queries';
import type { AnswerInput, AnswerResult, AssistantQuestion } from '@/lib/api/domains/weldbooks-assistant';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';
import { questionOfMessage } from './question-status';

/** Accounts worth a button in a chat. */
const CHOICES = 2;

interface Choice {
  label: string;
  input: AnswerInput;
  account: string | null;
}

/** The answers of the card: what the books think, the accounts that fit, and private. */
function choicesOf(question: AssistantQuestion, copy: { questions: Parameters<typeof yesLabel>[1]; private: string }): Choice[] {
  const yes = yesInput(question);
  const out: Choice[] = yes ? [{ label: yesLabel(question, copy.questions), input: yes, account: question.answer?.name ?? null }] : [];
  for (const choice of question.choices.slice(0, CHOICES)) {
    out.push({ label: choice.name, input: categoryInput(question, choice), account: choice.name });
  }
  out.push({ label: copy.private, input: { how: 'private', alsoLineIds: question.alsoLineIds }, account: null });
  return out;
}

interface CardMessage {
  id: string;
  parentId?: string;
  metadata?: unknown;
  authorId?: string;
}

function PaymentCard({ message, channelId, lineId, asker }: Readonly<{ message: CardMessage; channelId: string; lineId: string; asker: string | null }>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.chat;
  const questions = t.weldbooksAssistant.questions;
  const { formatMoney, formatDate } = useWeldbooksFormat();
  const canBook = useCan('banking:update');
  const query = useAssistantQuestion(lineId);
  const answer = useAnswerQuestion();
  const undo = useUndoAnswer();
  const send = useSendMessage();
  const qc = useQueryClient();
  const [question, setQuestion] = useState<AssistantQuestion | null>(null);
  const [done, setDone] = useState<{ text: string; result: AnswerResult | null } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // The payment stays in view after the answer took it off the list.
  const shown = question ?? query.data ?? null;
  if (query.isLoading) return <Skeleton className="mt-2 h-20 w-full max-w-sm rounded-xl" />;
  // Booked by somebody already, or of other books than the ones that are open.
  if (!shown) return null;

  const { line } = shown;
  const busy = answer.isPending || undo.isPending || send.isPending;
  const failed = (cause: unknown) => setError(`${questions.failed}: ${cause instanceof Error ? cause.message : ''}`);

  const book = ({ input, account }: Choice) => {
    setError(null);
    setQuestion(shown);
    answer.mutate(
      { lineId, input },
      {
        onSuccess: (result) => {
          setDone({ text: account ? fill(copy.books, { account }) : `${bookedText(input, account, questions)} ${copy.done}`, result });
          // The answer closed the question as well.
          invalidateAfterQuestion(qc, channelId);
        },
        onError: failed,
      },
    );
  };
  const say = (text: string) => {
    setError(null);
    send.mutate(
      { channelId, content: text, parentId: message.id },
      { onSuccess: () => setDone({ text: asker ? fill(copy.sent, { name: asker }) : copy.sentAll, result: null }), onError: failed },
    );
  };
  const change = () => {
    const result = done?.result;
    if (!result) {
      setDone(null);
      return;
    }
    undo.mutate({ lineIds: result.booked, ruleId: result.rule?.id ?? null }, { onSuccess: () => setDone(null), onError: failed });
  };
  const replies = [copy.office, copy.private];

  return (
    <div data-testid="message-payment-question" className="mt-2 w-full max-w-sm space-y-3 rounded-xl border bg-card p-3 text-sm text-card-foreground">
      <div className="flex items-start gap-2.5">
        <Landmark className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="flex items-baseline justify-between gap-3 font-medium">
            <span className="min-w-0 truncate">{counterparty(shown, questions)}</span>
            <span className="shrink-0 tabular-nums">{formatMoney(line.amount, line.currency)}</span>
          </p>
          <p className="truncate text-[13px] text-muted-foreground">
            {[formatDate(line.date), line.description].filter(Boolean).join(' · ')}
          </p>
        </div>
      </div>
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
      {done ? (
        <div className="space-y-1">
          <p role="status">{done.text}</p>
          <Button variant="link" size="sm" className="h-auto p-0 text-muted-foreground" disabled={busy} onClick={change}>
            {copy.undo}
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {canBook
            ? choicesOf(shown, { questions, private: copy.private }).map((choice, index) => (
                <Button key={choice.label} size="sm" variant={index === 0 ? 'default' : 'outline'} disabled={busy} onClick={() => book(choice)}>
                  {choice.label}
                </Button>
              ))
            : replies.map((text) => (
                <Button key={text} size="sm" variant="outline" disabled={busy} onClick={() => say(text)}>
                  {text}
                </Button>
              ))}
          {canBook ? (
            <>
              {isMoneyIn(line.amount) || shown.hasDocument ? null : (
                <Button asChild size="sm" variant="ghost">
                  <Link href={`/weldbooks/banking/process?lineId=${encodeURIComponent(lineId)}&action=receipt`}>
                    <Camera className="size-4" aria-hidden="true" />
                    {copy.receipt}
                  </Link>
                </Button>
              )}
              <Button asChild size="sm" variant="ghost">
                <Link href="/weldbooks/today/questions">{copy.more}</Link>
              </Button>
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}

function ForChannel({ message, channelId, membersMap }: Readonly<{ message: CardMessage; channelId: string; membersMap?: Map<string, string> }>) {
  const canSee = useCan('banking:read');
  const { data } = useChannel(channelId);
  const channel = data?.data;
  if (!canSee || channel?.entityType !== 'bank_transaction' || !channel.entityId) return null;
  const asker = message.authorId ? (membersMap?.get(message.authorId) ?? null) : null;
  return <PaymentCard message={message} channelId={channelId} lineId={channel.entityId} asker={asker} />;
}

/** The payment under a question that still needs an answer; nothing for any other message (no hooks run for it). */
export function MessagePaymentQuestion(props: Readonly<{ message: CardMessage; channelId: string; membersMap?: Map<string, string> }>) {
  if (!isQuestionsAvailable() || !isBooksAssistantAvailable()) return null;
  const question = questionOfMessage(props.message);
  if (!question || question.status === 'resolved') return null;
  return <ForChannel {...props} />;
}
