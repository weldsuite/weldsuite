/**
 * Everything one question about an order can do, for the island over the orders
 * and for the card on a phone. Money, cancelling and limits only happen when the
 * person presses the answer; words they type are read and then wait for a press.
 */
import { useState, type ReactNode } from 'react';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import type {
  AnswerOrderQuestionInput,
  CustomerMessage,
  OrderAnswerHow,
  OrderQuestion,
  OrderReading,
} from '@weldsuite/app-api-client/schemas/commerce-assistant';
import { isCommerceAiAvailable, useAnswerOrderQuestion, useCustomerMessage, useReadOrderAnswer } from '@/hooks/queries/use-commerce-assistant-queries';
import type { LeadAction } from '@/components/weldagent/work/lead-island';
import { getLocale } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/provider';
import { amount } from '../lib/assistant-format';
import { questionText, raisedLimit, type AssistantCopy } from '../lib/assistant-text';
import { errorMessage, fill } from '../lib/text';
import { AddressForm } from './components/address-form';
import { MessageDraft } from './components/message-draft';

/** What a read sentence says to do, with whatever numbers it came with. */
export function inputFromReading(reading: OrderReading): AnswerOrderQuestionInput | null {
  if (!reading.how) return null;
  const input: AnswerOrderQuestionInput = { how: reading.how };
  const { amount: value, productId, variantId, comment } = reading.params;
  if (typeof value === 'number' && value > 0) input.amount = value;
  if (typeof productId === 'string') input.productId = productId;
  if (typeof variantId === 'string') input.variantId = variantId;
  if (typeof comment === 'string') input.comment = comment;
  return input;
}

/** An answer that needs something the words did not give. */
function isComplete(input: AnswerOrderQuestionInput): boolean {
  if (input.how === 'raise_limit') return input.amount !== undefined;
  if (input.how === 'is_product') return input.productId !== undefined;
  if (input.how === 'correct') return input.address !== undefined;
  return true;
}

/** What was read from their words, said back: a press does it, nothing happens before. */
function readBack(
  reading: OrderReading,
  copy: AssistantCopy['question'],
  on: { doIt: (input: AnswerOrderQuestionInput) => void; typeAddress: () => void; dismiss: () => void },
): { detail: string; actions: LeadAction[] } {
  const input = inputFromReading(reading);
  const ready = input && isComplete(input) ? input : null;
  return {
    detail: ready ? reading.reply : reading.reply || copy.notUnderstood,
    actions: [
      ...(ready ? [{ label: copy.yesDoThat, onSelect: () => on.doIt(ready) }] : []),
      ...(input?.how === 'correct' ? [{ label: copy.knowAddress, onSelect: on.typeAddress }] : []),
      { label: copy.no, onSelect: on.dismiss },
    ],
  };
}

export interface OrderAnswering {
  headline: string;
  detail: string;
  actions: LeadAction[];
  busy: boolean;
  onSay?: (text: string) => void;
  children: ReactNode;
  dialog: ReactNode;
}

export function useOrderAnswering(question: OrderQuestion, onAnswered: (how: OrderAnswerHow) => void): OrderAnswering {
  const { t } = useI18n();
  const copy = t.weldcommerceAssistant.question;
  const canAnswer = useCan('orders:update');
  const answer = useAnswerOrderQuestion();
  const read = useReadOrderAnswer();
  const write = useCustomerMessage();
  const [reading, setReading] = useState<OrderReading | null>(null);
  const [typingAddress, setTypingAddress] = useState(false);
  const [message, setMessage] = useState<CustomerMessage | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ai = isCommerceAiAvailable();
  const text = questionText(question, copy);

  const send = (input: AnswerOrderQuestionInput) => {
    if (answer.isPending) return;
    setError(null);
    answer.mutate(
      { id: question.id, input },
      {
        onSuccess: () => onAnswered(input.how),
        onError: (cause) => setError(errorMessage(cause, t.weldcommerceAssistant.common.failed)),
      },
    );
  };

  const writeToCustomer = () => {
    setError(null);
    write.mutate(
      { id: question.id, locale: getLocale() },
      {
        onSuccess: (draft) => setMessage({ ...draft, to: draft.to ?? question.customerEmail }),
        onError: () => setError(copy.writeFailed),
      },
    );
  };

  const say = (words: string) => {
    setError(null);
    setReading(null);
    read.mutate(
      { id: question.id, text: words, locale: getLocale() },
      { onSuccess: setReading, onError: (cause) => setError(errorMessage(cause, t.weldcommerceAssistant.common.failed)) },
    );
  };

  const canWrite = ai && !!question.customerEmail && !message;
  const writeAction: LeadAction = { label: copy.write, plain: true, onSelect: writeToCustomer };

  const answers = (): LeadAction[] => {
    switch (question.kind) {
      case 'approval': {
        const raised = raisedLimit(question);
        return [
          { label: copy.letThrough, onSelect: () => send({ how: 'approve' }) },
          { label: copy.notThisTime, onSelect: () => send({ how: 'reject' }) },
          ...(raised === null
            ? []
            : [{ label: fill(copy.raiseLimit, { amount: amount(raised, question.currency) }), onSelect: () => send({ how: 'raise_limit', amount: raised }) }]),
        ];
      }
      case 'address':
        return [
          { label: copy.knowAddress, onSelect: () => setTypingAddress(true) },
          { label: copy.handled, onSelect: () => send({ how: 'handled' }) },
          ...(canWrite ? [writeAction] : []),
        ];
      case 'payment_failed':
        return [
          { label: copy.sendLink, onSelect: () => send({ how: 'send_link' }) },
          { label: copy.wait, onSelect: () => send({ how: 'wait' }) },
          { label: copy.cancelOrder, onSelect: () => setConfirming(true) },
        ];
      case 'unknown_product':
        return [
          ...question.suggestions.slice(0, 3).map((item) => ({
            label: item.name,
            plain: true,
            onSelect: () => send({ how: 'is_product', productId: item.productId, variantId: item.variantId }),
          })),
          { label: copy.handled, plain: true, onSelect: () => send({ how: 'handled' }) },
        ];
      case 'no_stock':
        return [
          { label: copy.waitForIt, onSelect: () => send({ how: 'wait' }) },
          { label: copy.handled, onSelect: () => send({ how: 'handled' }) },
          ...(canWrite ? [writeAction] : []),
        ];
    }
  };

  let actions: LeadAction[] = [];
  let detail = text.detail;
  if (canAnswer && reading) {
    ({ detail, actions } = readBack(reading, copy, {
      doIt: (input) => (input.how === 'cancel_order' ? setConfirming(true) : send(input)),
      typeAddress: () => setTypingAddress(true),
      dismiss: () => setReading(null),
    }));
  } else if (canAnswer) {
    actions = answers();
  }

  const children = (
    <div className="space-y-3">
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {write.isPending ? <p className="animate-pulse text-sm text-muted-foreground">{copy.writing}</p> : null}
      {message ? <MessageDraft message={message} onChange={setMessage} /> : null}
      {typingAddress && question.kind === 'address' ? (
        <AddressForm question={question} onSave={(address) => send({ how: 'correct', address })} />
      ) : null}
      {canAnswer && canWrite && question.kind !== 'address' && question.kind !== 'no_stock' ? (
        <Button type="button" variant="link" size="sm" className="h-auto p-0 text-muted-foreground" onClick={writeToCustomer}>
          {copy.write}
        </Button>
      ) : null}
    </div>
  );

  return {
    headline: text.headline,
    detail,
    actions,
    busy: answer.isPending || read.isPending,
    onSay: ai && canAnswer ? say : undefined,
    children,
    dialog: (
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={fill(copy.cancelTitle, { number: question.orderNumber })}
        description={copy.cancelDescription}
        confirmLabel={copy.cancelOrder}
        variant="destructive"
        onConfirm={() => {
          setConfirming(false);
          send({ how: 'cancel_order' });
        }}
      />
    ),
  };
}
