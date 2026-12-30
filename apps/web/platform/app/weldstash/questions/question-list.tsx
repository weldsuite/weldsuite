/** The questions as rows: what each is about and the numbers that make it a question. */
import { CheckCircle2 } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import type { StashAnswerHow, StashQuestion } from '@weldsuite/app-api-client/schemas/stash-assistant';
import { fill } from '@/components/weldagent/visuals/fill';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { useStashFormat, type StashFormat } from '../assistant/format';
import { ItemThumb } from '../assistant/item-thumb';

export interface Answered {
  question: StashQuestion;
  how: StashAnswerHow;
  doneId: string | null;
}

interface RowText {
  name: string;
  sub: string;
  cols: Array<{ label: string; value: string }>;
  since: string;
}

type Copy = ReturnType<typeof useI18n>['t']['weldstashAssistant']['questions'];

function sinceText(since: string, copy: Copy, format: StashFormat): string {
  return new Date(since).toDateString() === new Date().toDateString()
    ? copy.sinceToday
    : fill(copy.since, { date: format.day(since) });
}

function rowText(question: StashQuestion, copy: Copy, format: StashFormat): RowText {
  const cols = copy.cols;
  const { number, shortDay, plural } = format;
  switch (question.kind) {
    case 'count_difference':
      return {
        name: question.item.name,
        sub: question.locationCode ? fill(copy.bin, { code: question.locationCode }) : (question.item.sku ?? ''),
        cols: [
          { label: cols.books, value: number(question.expected) },
          { label: cols.counted, value: number(question.counted) },
          { label: cols.difference, value: `${question.difference > 0 ? '+' : ''}${number(question.difference)}` },
        ],
        since: fill(copy.countedOn, { date: format.day(question.countedAt) }),
      };
    case 'expires_first':
      return {
        name: question.item.name,
        sub: [question.expiringLocationCode, question.otherLocationCode].filter(Boolean).join(', '),
        cols: [
          { label: cols.inStock, value: number(question.inStock) },
          { label: fill(cols.expiresOn, { date: shortDay(question.expiresOn) }), value: number(question.expiring) },
          { label: cols.expiresLater, value: number(Math.max(0, question.inStock - question.expiring)) },
        ],
        since: sinceText(question.since, copy, format),
      };
    case 'parcel_still':
      return {
        name: question.orderNumber ? fill(copy.order, { number: question.orderNumber }) : copy.parcelNoName,
        sub: question.customerName || question.city ? fill(copy.parcelTo, { name: [question.customerName, question.city].filter(Boolean).join(', ') }) : '',
        cols: [
          { label: cols.carrier, value: question.carrier ?? '—' },
          { label: cols.lastScan, value: question.lastScanAt ? shortDay(question.lastScanAt) : '—' },
          { label: cols.expected, value: question.expectedOn ? shortDay(question.expectedOn) : '—' },
        ],
        since: plural(question.daysStill, copy.noScan),
      };
    case 'late_delivery':
      return {
        name: question.supplierName ?? question.poNumber,
        sub: fill(copy.order, { number: question.poNumber }),
        cols: [
          { label: cols.expected, value: shortDay(question.expectedDate) },
          { label: cols.runsOut, value: number(question.runsOut.length) },
        ],
        since: plural(question.daysLate, copy.daysLate),
      };
  }
}

export function QuestionList({
  questions,
  answered,
  currentId,
  onSelect,
  onUndo,
  undoing,
}: Readonly<{
  questions: readonly StashQuestion[];
  answered: readonly Answered[];
  currentId: string | null;
  onSelect: (id: string) => void;
  onUndo: (entry: Answered) => void;
  undoing: boolean;
}>) {
  const { t } = useI18n();
  const copy = t.weldstashAssistant.questions;
  const format = useStashFormat();
  const byId = new Map(answered.map((entry) => [entry.question.id, entry]));
  // Answered ones stay where they were, even after the server dropped them.
  const all = [...questions, ...answered.map((entry) => entry.question).filter((question) => !questions.some((other) => other.id === question.id))];

  return (
    <ul aria-label={copy.listLabel} className="border-t">
      {all.map((question) => {
        const row = rowText(question, copy, format);
        const done = byId.get(question.id);
        const current = question.id === currentId;
        return (
          <li key={question.id} className={cn('relative flex flex-wrap items-center gap-x-6 gap-y-2 border-b px-5 py-3.5', current && 'bg-agent-soft')}>
            <ItemThumb url={question.item?.imageUrl} />
            <div className="min-w-0 flex-1 basis-48">
              {/* The button stretches over the row, so the whole row picks the question. */}
              {done ? (
                <p className="truncate text-[15px] font-medium">{row.name}</p>
              ) : (
                <button type="button" aria-current={current ? 'true' : undefined} onClick={() => onSelect(question.id)} className="block max-w-full truncate text-left text-[15px] font-medium after:absolute after:inset-0">
                  {row.name}
                </button>
              )}
              <p className="truncate text-[13px] text-muted-foreground">{row.sub}</p>
            </div>
            <dl className="flex gap-x-6 text-[13px]">
              {row.cols.map((col) => (
                <div key={col.label}>
                  <dt className="text-muted-foreground">{col.label}</dt>
                  <dd className="tabular-nums">{col.value}</dd>
                </div>
              ))}
            </dl>
            <div className="ml-auto text-sm">
              {done ? (
                <span className="relative flex items-center gap-2 text-agent-ink">
                  <CheckCircle2 className="size-4" aria-hidden="true" />
                  {copy.answered[done.how]}
                  {done.doneId ? (
                    <Button variant="ghost" size="sm" disabled={undoing} aria-label={`${copy.undo}: ${row.name}`} onClick={() => onUndo(done)}>
                      {copy.undo}
                    </Button>
                  ) : null}
                </span>
              ) : (
                <span className="text-muted-foreground">{question.mine ? row.since : copy.other}</span>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
