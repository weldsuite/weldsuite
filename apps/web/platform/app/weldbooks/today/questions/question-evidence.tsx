/** What the books know about a payment: the bank line itself, earlier ones of the same name, and why an answer was suggested. */
import { ReceiptText } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { RecordLink } from '@/components/object-panel/record-link';
import type { AssistantQuestion } from '@/lib/api/domains/weldbooks-assistant';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';
import { reasonLabel } from '../../banking/components/suggestion-list';
import { fill, isMoneyIn, plainAmount } from '../question-model';

/** The record types a suggestion can point to; a rule has no panel of its own. */
const PANEL_TYPES = { invoice: 'invoice', bill: 'bill', payment: 'payment', deposit: 'deposit' } as const;

export function QuestionEvidence({ question }: Readonly<{ question: AssistantQuestion }>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.questions;
  const { formatMoney, formatDate } = useWeldbooksFormat();
  const { line, suggestion, earlier } = question;
  const moneyIn = isMoneyIn(line.amount);
  const panelType = suggestion && suggestion.type !== 'rule' ? PANEL_TYPES[suggestion.type] : null;

  return (
    <section aria-labelledby={`evidence-${question.id}`} className="space-y-4 rounded-lg bg-muted/50 p-4 text-sm">
      <h3 id={`evidence-${question.id}`} className="font-medium">
        {copy.evidence}
      </h3>
      <div className="space-y-1">
        <p>
          <span className="font-medium tabular-nums">
            {moneyIn ? copy.received : copy.paid} {formatMoney(plainAmount(line.amount), line.currency)}
          </span>{' '}
          <span className="text-muted-foreground">{fill(copy.on, { date: formatDate(line.date) })}</span>
        </p>
        <p className="break-words text-muted-foreground">{line.description?.trim() || copy.noDescription}</p>
        <RecordLink type="bank_transaction" id={line.id} label={copy.openLine} />
      </div>

      {suggestion && panelType ? (
        <div className="space-y-1.5">
          <h4 className="text-xs font-medium text-muted-foreground">{copy.reasons}</h4>
          <RecordLink
            type={panelType}
            id={suggestion.id}
            label={suggestion.number ?? suggestion.contactName ?? '—'}
            secondary={formatMoney(suggestion.amount, line.currency)}
          />
          <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
            {suggestion.reasons.map((reason) => (
              <li key={reason}>{reasonLabel(reason, t.weldbooksUs.banking.suggestions.reasons)}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="space-y-1.5">
        <h4 className="text-xs font-medium text-muted-foreground">{copy.earlier}</h4>
        {earlier.length === 0 ? (
          <p className="text-muted-foreground">{copy.noEarlier}</p>
        ) : (
          <ul className="space-y-1">
            {earlier.map((entry) => (
              <li key={entry.id} className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate text-muted-foreground">
                  {formatDate(entry.date)}
                  {entry.account ? `, ${entry.account.name}` : ''}
                </span>
                <span className="shrink-0 tabular-nums">{formatMoney(plainAmount(entry.amount), line.currency)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {moneyIn ? null : (
        <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
          <ReceiptText className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{question.hasDocument ? copy.hasDocument : copy.noDocument}</span>
          {question.hasDocument ? null : (
            <Button variant="link" size="sm" className="h-auto p-0" asChild>
              <Link href={`/weldbooks/banking/process?lineId=${encodeURIComponent(line.id)}&action=receipt`}>{copy.addReceipt}</Link>
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
