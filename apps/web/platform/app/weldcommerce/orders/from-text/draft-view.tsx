/** What they sent, with the read words marked, beside the order it became. */
import { Trash2 } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import { ProductThumbnail } from '@/components/objects/product/product-thumbnail';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { amount, dayMonth, number } from '../../lib/assistant-format';
import type { AssistantCopy } from '../../lib/assistant-text';
import { fill } from '../../lib/text';
import { netTotal, segments, type Draft, type DraftLine } from './model';

export function SourceText({ draft, activeKey }: Readonly<{ draft: Draft; activeKey: string | null }>) {
  const { t } = useI18n();
  const copy = t.weldcommerceAssistant.fromText;
  const marks = [
    ...draft.lines.map((line) => ({ key: line.key, quote: line.quote })),
    ...(draft.idea.wantedBy ? [{ key: 'date', quote: draft.idea.wantedBy.quote }] : []),
  ];
  const { sender } = draft.idea;
  return (
    <section aria-label={copy.sourceTitle} className="space-y-3 border-b bg-muted/20 p-4 md:p-6 lg:border-b-0 lg:border-r">
      <h2 className="text-sm font-medium">{copy.sourceTitle}</h2>
      <div className="rounded-2xl border bg-card text-card-foreground">
        {sender.name || sender.email ? (
          <div className="border-b px-4 py-3 text-sm">
            <p className="font-medium">{sender.name ?? sender.email}</p>
            {sender.name && sender.email ? <p className="text-muted-foreground">{sender.email}</p> : null}
          </div>
        ) : null}
        <p className="whitespace-pre-wrap break-words px-4 py-4 text-sm leading-7">
          {segments(draft.idea.sourceText, marks).map((segment, index) =>
            segment.mark ? (
              <mark
                key={`${index}-${segment.mark}`}
                className={cn('rounded bg-agent-soft px-1 text-inherit', segment.mark === activeKey && 'ring-2 ring-agent-ink')}
              >
                {segment.text}
              </mark>
            ) : (
              <span key={`${index}-text`}>{segment.text}</span>
            ),
          )}
        </p>
      </div>
    </section>
  );
}

/** Their own words while the line is not certain, then what is in stock. */
function lineNote(line: DraftLine, copy: AssistantCopy['fromText']): string | null {
  if (!line.sure) return fill(copy.theyWrote, { words: line.quote });
  return line.free === null ? null : fill(copy.inStock, { count: number(line.free) });
}

function LineRow({
  line,
  currency,
  active,
  onChange,
  onRemove,
}: Readonly<{ line: DraftLine; currency: string; active: boolean; onChange: (line: DraftLine) => void; onRemove: () => void }>) {
  const { t } = useI18n();
  const copy = t.weldcommerceAssistant.fromText;
  const name = line.item?.name ?? fill(copy.notFound, { words: line.quote });
  const note = lineNote(line, copy);
  return (
    <li className={cn('grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-t px-4 py-3 first:border-t-0 sm:grid-cols-[minmax(0,1fr)_5rem_6rem_6rem_2rem]', active && 'bg-agent-soft')}>
      <div className="flex min-w-0 items-center gap-2.5">
        <ProductThumbnail url={line.item?.imageUrl ?? null} />
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{name}</p>
          {note ? <p className="truncate text-xs text-muted-foreground">{note}</p> : null}
        </div>
      </div>
      <Input
        type="number"
        min={1}
        step={1}
        inputMode="numeric"
        aria-label={`${copy.quantity} ${name}`}
        className="h-8 w-20 justify-self-end text-right"
        value={line.quantity}
        onChange={(event) => {
          const quantity = Math.trunc(Number(event.target.value));
          if (quantity >= 1) onChange({ ...line, quantity });
        }}
      />
      <span className="text-right text-sm tabular-nums">{amount(line.unitPrice, currency)}</span>
      <span className="text-right text-sm tabular-nums">{line.unitPrice === null ? '—' : amount(line.unitPrice * line.quantity, currency)}</span>
      <Button type="button" variant="ghost" size="icon" className="size-8 justify-self-end text-muted-foreground" aria-label={fill(copy.remove, { name })} onClick={onRemove}>
        <Trash2 aria-hidden="true" />
      </Button>
    </li>
  );
}

export function DraftOrder({
  draft,
  activeKey,
  onLine,
  onRemove,
}: Readonly<{ draft: Draft; activeKey: string | null; onLine: (line: DraftLine) => void; onRemove: (key: string) => void }>) {
  const { t } = useI18n();
  const copy = t.weldcommerceAssistant.fromText;
  const { idea, customer } = draft;
  // Terms and limit are of the customer that was read, not of one picked since.
  const known = idea.customer && idea.customer.id === customer?.id ? idea.customer : null;
  const facts = [
    known?.paymentTermsDays != null ? fill(copy.terms, { days: known.paymentTermsDays }) : null,
    known?.open != null && known.creditLimit != null ? fill(copy.limit, { open: amount(known.open, idea.currency), limit: amount(known.creditLimit, idea.currency) }) : null,
    known?.open != null && known.creditLimit == null ? fill(copy.open, { open: amount(known.open, idea.currency) }) : null,
  ].filter(Boolean);
  const notes = [
    idea.wantedBy ? fill(copy.wantedBy, { date: dayMonth(idea.wantedBy.date) }) : null,
    idea.onInvoice ? copy.invoice : null,
    idea.reference ? fill(copy.reference, { reference: idea.reference }) : null,
    idea.note,
  ].filter(Boolean);

  return (
    <section aria-label={copy.draft} className="min-w-0 space-y-4 p-4 md:p-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="truncate text-[29px] font-medium leading-tight tracking-tight">{customer?.name ?? copy.pickCustomer}</h1>
          {facts.length > 0 ? <p className="text-sm text-muted-foreground">{facts.join(', ')}</p> : null}
        </div>
        <SoftBadge tone="warning">{copy.draft}</SoftBadge>
      </div>
      <ul className="overflow-hidden rounded-2xl border bg-card">
        {draft.lines.map((line) => (
          <LineRow key={line.key} line={line} currency={idea.currency} active={line.key === activeKey} onChange={onLine} onRemove={() => onRemove(line.key)} />
        ))}
      </ul>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <ul className="space-y-1 text-sm">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
        <div className="ml-auto text-right">
          <p className="text-sm text-muted-foreground">{copy.withoutVat}</p>
          <p className="text-lg font-semibold tabular-nums">{amount(netTotal(draft.lines), idea.currency)}</p>
          <p className="max-w-60 text-xs text-muted-foreground">{copy.totalNote}</p>
        </div>
      </div>
    </section>
  );
}
