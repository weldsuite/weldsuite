/** What a company may owe against what it owes now and with this order, as three bars. */
import type { ApprovalQuestion } from '@weldsuite/app-api-client/schemas/commerce-assistant';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { amount } from '../lib/assistant-format';

export function LimitPicture({ question }: Readonly<{ question: ApprovalQuestion }>) {
  const { t } = useI18n();
  const copy = t.weldcommerceAssistant.question;
  const limit = question.creditLimit;
  if (limit === null) return null;
  const rows = [
    { label: copy.limitBar, value: limit },
    { label: copy.openBar, value: question.open },
    { label: copy.withThisOrder, value: question.open + question.total },
  ];
  const max = Math.max(...rows.map((row) => row.value), 1);
  return (
    <dl className="space-y-2 rounded-2xl bg-muted/40 p-3">
      {rows.map((row, index) => (
        <div key={row.label}>
          <div className="flex justify-between gap-2 text-xs">
            <dt className="text-muted-foreground">{row.label}</dt>
            <dd className="tabular-nums">{amount(row.value, question.currency)}</dd>
          </div>
          <div className="mt-1 h-1.5 rounded-full bg-muted">
            <div
              className={cn('h-full rounded-full', index === 2 && row.value > limit ? 'bg-agent-ink' : 'bg-foreground/40')}
              style={{ width: `${Math.min(100, (row.value / max) * 100)}%` }}
            />
          </div>
        </div>
      ))}
    </dl>
  );
}
