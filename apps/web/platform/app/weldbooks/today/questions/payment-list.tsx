/**
 * The payments the questions are about, as the bank gave them: what this visit
 * booked on top, then what is still open. The one being asked about carries
 * the agent's mark and shows what the books know: earlier payments of the same
 * name, the document it seems to belong to, and the receipt.
 */
import { useEffect, useRef, type ReactNode } from 'react';
import { Check, ReceiptText } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { cn } from '@weldsuite/ui/lib/utils';
import { RecordLink } from '@/components/object-panel/record-link';
import type { AssistantQuestion } from '@/lib/api/domains/weldbooks-assistant';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';
import { reasonLabel } from '../../banking/components/suggestion-list';
import { counterparty, isMoneyIn } from '../question-model';

/** The record types a suggestion can point to; a rule has no panel of its own. */
const PANEL_TYPES = { invoice: 'invoice', bill: 'bill', payment: 'payment', deposit: 'deposit' } as const;

const COLUMNS = 'grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 px-4 sm:grid-cols-[6.5rem_minmax(0,1fr)_minmax(0,12rem)_7rem] md:px-6';

/** An answer of this visit, and what taking it back undoes. */
export interface Answered {
  question: AssistantQuestion;
  /** Where it went: the account, or what was done with it. */
  bookedTo: string;
  lineIds: string[];
  ruleId: string | null;
}

/** Date, name, where it is booked and the amount; on a phone the date and the booking go under the name. */
function Cells({ date, name, sub, booked, amount }: Readonly<Record<'date' | 'name' | 'amount', ReactNode> & { sub?: ReactNode; booked?: ReactNode }>) {
  return (
    <>
      <span className="hidden tabular-nums text-muted-foreground sm:block">{date}</span>
      <span className="min-w-0">
        <span className="block truncate">{name}</span>
        {sub ? <span className="block truncate text-[13px] font-normal text-muted-foreground">{sub}</span> : null}
        <span className="block truncate text-[13px] font-normal text-muted-foreground sm:hidden">
          {date}
          {booked ? <> · {booked}</> : null}
        </span>
      </span>
      <span className="hidden min-w-0 truncate text-muted-foreground sm:block">{booked}</span>
      <span className="text-right tabular-nums">{amount}</span>
    </>
  );
}

function Evidence({ question }: Readonly<{ question: AssistantQuestion }>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.questions;
  const { formatMoney, formatDate } = useWeldbooksFormat();
  const { line, suggestion, earlier } = question;
  const panelType = suggestion && suggestion.type !== 'rule' ? PANEL_TYPES[suggestion.type] : null;
  return (
    <div className="border-b bg-muted/30 text-sm">
      {earlier.length > 0 ? (
        <ul aria-label={copy.earlier}>
          {earlier.map((entry) => (
            <li key={entry.id} className={cn(COLUMNS, 'py-2 text-muted-foreground')}>
              <Cells
                date={formatDate(entry.date)}
                name={copy.earlierRow}
                booked={entry.account?.name}
                amount={formatMoney(entry.amount, line.currency)}
              />
            </li>
          ))}
        </ul>
      ) : null}
      {earlier.length === 0 && !suggestion ? (
        <p className="px-4 pt-3 text-muted-foreground sm:pl-[8.5rem] md:pl-36">{copy.noEarlier}</p>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-[13px] text-muted-foreground sm:pl-[8.5rem] md:pl-36">
        {suggestion && panelType ? (
          <span className="flex min-w-0 flex-wrap items-center gap-2">
            <RecordLink
              type={panelType}
              id={suggestion.id}
              label={suggestion.number ?? suggestion.contactName ?? '—'}
              secondary={formatMoney(suggestion.amount, line.currency)}
            />
            {suggestion.reasons.map((reason) => reasonLabel(reason, t.weldbooksUs.banking.suggestions.reasons)).join(', ')}
          </span>
        ) : null}
        {isMoneyIn(line.amount) ? null : (
          <span className="flex items-center gap-1.5">
            <ReceiptText className="size-4 shrink-0" aria-hidden="true" />
            {question.hasDocument ? copy.hasDocument : copy.noDocument}
            {question.hasDocument ? null : (
              <Button variant="link" size="sm" className="h-auto p-0 text-[13px]" asChild>
                <Link href={`/weldbooks/banking/process?lineId=${encodeURIComponent(line.id)}&action=receipt`}>{copy.addReceipt}</Link>
              </Button>
            )}
          </span>
        )}
        <RecordLink type="bank_transaction" id={line.id} label={copy.openLine} />
      </div>
    </div>
  );
}

function OpenRow({ question, current, onChoose }: Readonly<{ question: AssistantQuestion; current: boolean; onChoose: () => void }>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.questions;
  const { formatMoney, formatDate } = useWeldbooksFormat();
  const ref = useRef<HTMLLIElement | null>(null);
  const { line } = question;

  // The agent goes from payment to payment; the list goes with it.
  useEffect(() => {
    if (current) ref.current?.scrollIntoView?.({ block: 'nearest' });
  }, [current]);

  return (
    <li ref={ref} className="scroll-mt-12">
      <button
        type="button"
        aria-current={current || undefined}
        onClick={onChoose}
        className={cn(
          COLUMNS,
          'relative w-full border-b py-3 text-left text-sm transition-colors',
          current ? 'z-10 bg-agent-soft font-medium outline outline-2 -outline-offset-2 outline-agent-ink' : 'hover:bg-accent/50',
        )}
      >
        {current ? (
          <span aria-hidden="true" className="absolute bottom-0 right-0 bg-agent-ink px-1.5 text-[11px] font-medium leading-4 text-background">
            {copy.agent}
          </span>
        ) : null}
        <Cells
          date={formatDate(line.date)}
          name={counterparty(question, copy)}
          sub={line.description?.trim() || copy.noDescription}
          amount={formatMoney(line.amount, line.currency)}
        />
      </button>
      {current ? <Evidence question={question} /> : null}
    </li>
  );
}

function AnsweredRow({ answered, busy, onUndo }: Readonly<{ answered: Answered; busy: boolean; onUndo: () => void }>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.questions;
  const { formatMoney, formatDate } = useWeldbooksFormat();
  const { question, bookedTo } = answered;
  const name = counterparty(question, copy);
  return (
    <li className={cn(COLUMNS, 'border-b py-3 text-sm')}>
      <Cells
        date={formatDate(question.line.date)}
        name={
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate">{name}</span>
            <Check className="size-4 shrink-0 text-agent-ink" aria-hidden="true" />
            <Button
              variant="link"
              size="sm"
              className="h-auto shrink-0 p-0 text-[13px] text-muted-foreground"
              disabled={busy}
              aria-label={`${copy.undo}: ${name}`}
              onClick={onUndo}
            >
              {copy.undo}
            </Button>
          </span>
        }
        booked={bookedTo}
        amount={formatMoney(question.line.amount, question.line.currency)}
      />
    </li>
  );
}

export function PaymentList({
  answered,
  open,
  currentId,
  undoing,
  onChoose,
  onUndo,
}: Readonly<{
  answered: readonly Answered[];
  open: readonly AssistantQuestion[];
  currentId: string | null;
  undoing: boolean;
  onChoose: (id: string) => void;
  onUndo: (answered: Answered) => void;
}>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.questions;
  return (
    <>
      <div aria-hidden="true" className={cn(COLUMNS, 'sticky top-0 z-20 border-b bg-muted py-2 text-xs font-medium text-muted-foreground')}>
        <span className="hidden sm:block">{copy.columns.date}</span>
        <span>{copy.columns.payment}</span>
        <span className="hidden sm:block">{copy.columns.booked}</span>
        <span className="text-right">{copy.columns.amount}</span>
      </div>
      <ul aria-label={copy.title}>
        {answered.map((entry) => (
          <AnsweredRow key={entry.question.id} answered={entry} busy={undoing} onUndo={() => onUndo(entry)} />
        ))}
        {open.map((question) => (
          <OpenRow key={question.id} question={question} current={question.id === currentId} onChoose={() => onChoose(question.id)} />
        ))}
      </ul>
    </>
  );
}
