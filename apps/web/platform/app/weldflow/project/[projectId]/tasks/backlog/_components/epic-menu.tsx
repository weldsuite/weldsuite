/**
 * The epic picker in the Backlog's toolbar: all items, every epic (and
 * feature) with its progress, and the items without an epic. Picking one
 * filters the list; "Open epic page" opens the picked epic and "New epic" adds
 * one by title.
 */

import { useState, type FormEvent } from 'react';
import { ArrowUpRight, ChevronDown, Plus } from 'lucide-react';
import type { EpicRollup, ItemTypeNaming } from '@weldsuite/app-api-client/schemas/flow-agile';
import { Button } from '@weldsuite/ui/components/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { FilterButton } from '@weldsuite/ui/components/filter-button';
import { Input } from '@weldsuite/ui/components/input';
import { useRouter } from '@/lib/router';
import { useI18n } from '@/lib/i18n/provider';
import { TaskTypeBadge } from '@/components/weldflow/agile/task-type-badge';
import { epicPageHref } from '@/components/weldflow/agile/task-agile-fields';
import { NO_EPIC } from '@/app/weldflow/lib/backlog';

/** Points done over points; items done over items when nothing is estimated. */
export function epicPercent(epic: Pick<EpicRollup, 'items' | 'done' | 'points' | 'donePoints'>): number {
  if (epic.points > 0) return Math.round((epic.donePoints / epic.points) * 100);
  if (epic.items > 0) return Math.round((epic.done / epic.items) * 100);
  return 0;
}

const ALL = '__all__';

export function EpicMenu({
  epics,
  loading,
  failed,
  selected,
  onSelect,
  naming,
  featureLevel,
  projectId,
  canCreate,
  onCreate,
}: Readonly<{
  epics: readonly EpicRollup[];
  loading: boolean;
  failed: boolean;
  /** An epic's id, `NO_EPIC`, or null for all items. */
  selected: string | null;
  onSelect: (epicId: string | null) => void;
  naming: ItemTypeNaming;
  featureLevel: boolean;
  projectId: string;
  canCreate: boolean;
  onCreate: (title: string) => Promise<void>;
}>) {
  const { t, format } = useI18n();
  const copy = t.flowAgileBacklog.epics;
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);

  const current = selected && selected !== NO_EPIC ? epics.find((epic) => epic.id === selected) : undefined;
  let label = copy.all;
  if (current) label = current.title;
  else if (selected === NO_EPIC) label = copy.withoutEpic;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const next = title.trim();
    if (!next || busy) return;
    setBusy(true);
    try {
      await onCreate(next);
      setTitle('');
      setAdding(false);
    } catch {
      // The page showed why; keep the title to try again.
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <FilterButton aria-label={`${copy.title}: ${label}`} className="max-w-56 gap-1.5">
            <span className="truncate">{label}</span>
            <ChevronDown className="size-3.5 shrink-0" aria-hidden />
          </FilterButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-72">
          <DropdownMenuRadioGroup value={selected ?? ALL} onValueChange={(value) => onSelect(value === ALL ? null : value)}>
            <DropdownMenuRadioItem value={ALL}>{copy.all}</DropdownMenuRadioItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">{copy.title}</DropdownMenuLabel>
            {loading ? <DropdownMenuItem disabled>{t.common.labels.loading}</DropdownMenuItem> : null}
            {failed ? <DropdownMenuItem disabled>{copy.loadFailed}</DropdownMenuItem> : null}
            {!loading && !failed && epics.length === 0 ? (
              <p className="px-2 py-1.5 text-xs text-muted-foreground">{copy.empty}</p>
            ) : null}
            {epics.map((epic) => {
              const percent = epicPercent(epic);
              return (
                <DropdownMenuRadioItem key={epic.id} value={epic.id}>
                  <TaskTypeBadge type={epic.type} naming={naming} featureLevel={featureLevel} size="sm" />
                  <span className="min-w-0 flex-1 truncate">{epic.title}</span>
                  <span aria-label={format(copy.progress, { percent })} className="ml-auto pl-3 text-xs tabular-nums text-muted-foreground">
                    {percent}%
                  </span>
                </DropdownMenuRadioItem>
              );
            })}
            <DropdownMenuRadioItem value={NO_EPIC}>{copy.withoutEpic}</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          {current || canCreate ? <DropdownMenuSeparator /> : null}
          {current ? (
            <DropdownMenuItem onSelect={() => router.push(epicPageHref(projectId, current.id))}>
              <ArrowUpRight className="size-4" />
              {copy.openEpic}
            </DropdownMenuItem>
          ) : null}
          {canCreate ? (
            <DropdownMenuItem onSelect={() => setAdding(true)}>
              <Plus className="size-4" />
              {copy.newEpic}
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={adding} onOpenChange={(open) => !open && setAdding(false)}>
        <DialogContent className="sm:max-w-sm">
          <form onSubmit={submit} className="contents">
            <DialogHeader>
              <DialogTitle>{copy.newEpic}</DialogTitle>
            </DialogHeader>
            <Input
              autoFocus
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={copy.newEpicPlaceholder}
              aria-label={copy.newEpicPlaceholder}
              disabled={busy}
              maxLength={500}
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAdding(false)}>
                {t.flowAgile.shared.cancel}
              </Button>
              <Button type="submit" disabled={!title.trim() || busy}>
                {copy.newEpic}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
