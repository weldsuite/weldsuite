import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { keyBetween, newId, type BoardElement, type RecordRef, type RecordView } from '@weldsuite/board-engine';
import { Button } from '@weldsuite/ui/components/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { RecordSearchDialog } from '@/components/record-views/record-search-dialog';
import { recordKey } from '@/components/record-views/records';
import { uniqueRefs, useRecordViews } from '@/components/record-views/use-record-views';
import { useProjects } from '@/hooks/queries/use-projects-queries';
import { useAppApi } from '@/lib/api/use-app-api';
import { useI18n } from '@/lib/i18n/provider';
import type { BoardController } from '../editor/model/board-controller';
import { boardsQueryKey } from '../store/use-board-store';

/**
 * What the board's record cards show, fetched for the records on it and kept
 * up to date as cards come and go. `record` is what the renderer asks;
 * `version` changes when new views arrive, so the canvas redraws.
 */
export function useBoardRecords(c: BoardController | null, boardId: string): { record: (ref: RecordRef) => RecordView | null; version: number } {
  const { boards } = useAppApi();
  const { t } = useI18n();
  const kinds = t.weldboard.editor.records.kinds;
  const subscribe = c ? c.subscribe : () => () => undefined;
  const boardVersion = useSyncExternalStore(subscribe, () => (c ? c.board.version : 0));
  const refs = useMemo(
    () => uniqueRefs(c ? [...c.board.elements.values()].flatMap((el) => (el.type === 'record' && el.record ? [el.record] : [])) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [c, boardVersion],
  );
  const { data, dataUpdatedAt } = useRecordViews([...boardsQueryKey, 'records', boardId], refs, boards.records);
  const record = useMemo(
    () => (ref: RecordRef): RecordView | null => {
      const v = data?.[recordKey(ref)];
      if (!v) return null;
      return { title: v.title, subtitle: v.subtitle ?? undefined, status: v.status ?? undefined, kindLabel: kinds[ref.kind] };
    },
    [data, kinds],
  );
  return { record, version: dataUpdatedAt };
}

/** Adds WeldSuite records as cards: search any kind the person may see, click to add. */
export function RecordsDialog({ controller: c, open, onOpenChange }: { controller: BoardController; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useI18n();
  const add = (record: RecordRef) => {
    const at = c.center();
    const offset = (c.selection.size % 6) * 24;
    const el: BoardElement = {
      id: newId(),
      type: 'record',
      order: keyBetween(c.board.topOrder(null), null),
      x: at.x - 140 + offset,
      y: at.y - 48 + offset,
      w: 280,
      h: 96,
      record,
      createdBy: c.options.userId,
      createdAt: Date.now(),
    };
    c.apply({ type: 'create', elements: [el] }, { select: [el.id] });
  };
  return <RecordSearchDialog open={open} onOpenChange={onOpenChange} strings={t.weldboard.editor.records} onPick={add} />;
}

/** Turns the chosen stickies into WeldFlow tasks in a project (board-api makes the tasks and the task cards). */
export function TasksDialog({ boardId, elementIds, projectId, onOpenChange }: { boardId: string; elementIds: string[] | null; projectId: string | null; onOpenChange: (open: boolean) => void }) {
  const appApi = useAppApi();
  const queryClient = useQueryClient();
  const { t, format } = useI18n();
  const tr = t.weldboard.editor.records;
  const projects = useProjects({ pageSize: 100 });
  const [chosen, setChosen] = useState<string | null>(projectId);
  const [busy, setBusy] = useState(false);
  useEffect(() => setChosen(projectId), [projectId, elementIds]);
  const list = projects.data?.data ?? [];
  const count = elementIds?.length ?? 0;

  const submit = async () => {
    if (!elementIds || !chosen) return;
    setBusy(true);
    try {
      const { data } = await appApi.boards.tasks(boardId, { elementIds, projectId: chosen });
      toast.success(format(tr.created, { count: data.created.length }));
      void queryClient.invalidateQueries({ queryKey: [...boardsQueryKey, 'records', boardId] });
      onOpenChange(false);
    } catch {
      toast.error(tr.failed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={elementIds !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[420px]">
        <DialogHeader>
          <DialogTitle>{tr.toTasksTitle}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">{tr.toTasksDescription}</p>
        {!projectId &&
          (list.length ? (
            <Select value={chosen ?? undefined} onValueChange={setChosen}>
              <SelectTrigger aria-label={tr.project}>
                <SelectValue placeholder={tr.project} />
              </SelectTrigger>
              <SelectContent>
                {list.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <p className="text-sm text-muted-foreground">{projects.isLoading ? '' : tr.noProjects}</p>
          ))}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t.weldboard.editor.comments.cancel}
          </Button>
          <Button disabled={!chosen || busy || count === 0} onClick={() => void submit()}>
            {format(tr.create, { count })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
