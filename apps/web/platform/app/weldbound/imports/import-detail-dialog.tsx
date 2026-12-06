import { useMemo } from 'react';
import type { BoundImport } from '@weldsuite/app-api-client/schemas/bound';
import { Button } from '@weldsuite/ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { FieldGrid } from '@weldsuite/ui/components/field-grid';
import { useBoundTopics } from '@/hooks/queries/use-bound-queries';
import { useI18n } from '@/lib/i18n/provider';
import { fill, useBoundFormat } from '../lib/format';

/** Everything recorded about one import: the consent statement, the counts and the rows with errors. */
export function ImportDetailDialog({
  item,
  onOpenChange,
}: Readonly<{ item: BoundImport | null; onOpenChange: (open: boolean) => void }>) {
  const { t } = useI18n();
  const td = t.weldbound.imports.detail;
  const ti = t.weldbound.imports;
  const format = useBoundFormat();
  const topics = useBoundTopics(item !== null);
  const topicNames = useMemo(() => new Map((topics.data ?? []).map((topic) => [topic.id, topic.name])), [topics.data]);

  return (
    <Dialog open={item !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        {item && (
          <>
            <DialogHeader>
              <DialogTitle>{fill(td.title, { file: item.fileName })}</DialogTitle>
              <DialogDescription>{ti.statuses[item.status]}</DialogDescription>
            </DialogHeader>
            <div className="max-h-[70vh] space-y-5 overflow-y-auto pe-1">
              <FieldGrid
                fields={[
                  { label: ti.columns.rows, value: format.number(item.totalRows) },
                  { label: ti.columns.created, value: format.number(item.createdCount) },
                  { label: ti.columns.updated, value: format.number(item.updatedCount) },
                  { label: ti.columns.skipped, value: format.number(item.skippedCount) },
                  { label: ti.columns.errors, value: format.number(item.errorCount) },
                  { label: td.startedAt, value: format.dateTime(item.createdAt) },
                  ...(item.completedAt ? [{ label: td.completedAt, value: format.dateTime(item.completedAt) }] : []),
                  {
                    label: td.topics,
                    value: item.topicIds.map((id) => topicNames.get(id) ?? t.weldbound.contacts.unknownTopic).join(', '),
                  },
                  ...(item.consentCollectedAt
                    ? [{ label: td.consentCollectedAt, value: format.date(item.consentCollectedAt) }]
                    : []),
                ]}
              />
              <div className="space-y-1">
                <h3 className="text-sm font-medium">{td.attestation}</h3>
                <p className="whitespace-pre-wrap rounded-md bg-muted/50 p-3 text-sm">{item.attestation}</p>
              </div>
              <div className="space-y-2">
                <h3 className="text-sm font-medium">{td.errorsTitle}</h3>
                {item.errors && item.errors.length > 0 ? (
                  <ul className="max-h-64 divide-y overflow-y-auto rounded-md border text-sm">
                    {item.errors.map((error, index) => (
                      <li key={`${error.row}-${index}`} className="flex gap-3 px-3 py-2">
                        <span className="w-20 shrink-0 tabular-nums text-muted-foreground">
                          {fill(td.row, { row: error.row })}
                        </span>
                        <span className="min-w-0">{error.message}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">{td.noErrors}</p>
                )}
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                {td.close}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
