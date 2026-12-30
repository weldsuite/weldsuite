/**
 * "Done for you": what a fixed rule did without asking, per day, with the reason
 * and a button to take it back. App-neutral: every word comes from the props.
 */
import { Undo2 } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { fill } from '@/components/weldagent/visuals/fill';

export interface DoneTableRow {
  id: string;
  what: string;
  why: string;
  /** ISO 8601. */
  at: string;
  canUndo: boolean;
  undone: boolean;
  /** Said instead of the button when it cannot be taken back ("Parcels left"). */
  note?: string | null;
}

export interface DoneTableLabels {
  what: string;
  why: string;
  when: string;
  undo: string;
  undone: string;
  today: string;
  yesterday: string;
  /** Names the button for a screen reader; `{what}` is the row's own text. */
  undoFor: string;
}

export interface DoneTableProps {
  rows: readonly DoneTableRow[];
  labels: DoneTableLabels;
  locale: string;
  /** Without it (no permission) no row has a button. */
  onUndo?: (id: string) => void;
  /** The row being taken back; every button waits meanwhile. */
  busyId?: string | null;
  now?: Date;
}

function dayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

/** The rows per calendar day of the viewer, in the order they came in (newest first). */
function byDay(rows: readonly DoneTableRow[]): Array<{ key: string; date: Date; rows: DoneTableRow[] }> {
  const days = new Map<string, { key: string; date: Date; rows: DoneTableRow[] }>();
  for (const row of rows) {
    const date = new Date(row.at);
    const key = dayKey(date);
    const day = days.get(key) ?? { key, date, rows: [] };
    day.rows.push(row);
    days.set(key, day);
  }
  return [...days.values()];
}

function dayTitle(date: Date, now: Date, labels: DoneTableLabels, locale: string): string {
  if (dayKey(date) === dayKey(now)) return labels.today;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (dayKey(date) === dayKey(yesterday)) return labels.yesterday;
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long' }).format(date);
}

export function DoneTable({ rows, labels, locale, onUndo, busyId, now = new Date() }: Readonly<DoneTableProps>) {
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' });
  return (
    <div className="space-y-6">
      {byDay(rows).map((day) => {
        const title = dayTitle(day.date, now, labels, locale);
        return (
          <section key={day.key} aria-label={title} className="space-y-3">
            <h2 className="text-[15px] font-medium">{title}</h2>
            <div className="overflow-hidden rounded-2xl border bg-card text-card-foreground">
              <table className="block w-full text-sm sm:table sm:table-fixed">
                <thead className="hidden border-b text-left text-xs text-muted-foreground sm:table-header-group">
                  <tr>
                    <th scope="col" className="w-[40%] px-3 py-3 pl-4 font-medium">{labels.what}</th>
                    <th scope="col" className="w-[36%] px-3 py-3 font-medium">{labels.why}</th>
                    <th scope="col" className="w-24 px-3 py-3 font-medium">{labels.when}</th>
                    <th scope="col" className="px-3 py-3">
                      <span className="sr-only">{labels.undo}</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="block sm:table-row-group">
                  {day.rows.map((row) => (
                    <tr key={row.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t px-4 py-3 first:border-t-0 sm:table-row sm:p-0">
                      <td className="basis-full sm:px-3 sm:py-3 sm:pl-4">{row.what}</td>
                      <td className="basis-full text-muted-foreground sm:px-3 sm:py-3">{row.why}</td>
                      <td className="whitespace-nowrap tabular-nums text-muted-foreground sm:px-3 sm:py-3 sm:text-foreground">
                        <time dateTime={row.at}>{time.format(new Date(row.at))}</time>
                      </td>
                      <td className="ml-auto text-right sm:px-3 sm:py-2">
                        {row.undone ? (
                          <span className="text-muted-foreground">{labels.undone}</span>
                        ) : row.canUndo && onUndo ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={!!busyId}
                            aria-label={fill(labels.undoFor, { what: row.what })}
                            onClick={() => onUndo(row.id)}
                          >
                            <Undo2 aria-hidden="true" />
                            {labels.undo}
                          </Button>
                        ) : (
                          <span className="text-muted-foreground">{row.note ?? ''}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
    </div>
  );
}
