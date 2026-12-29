import { useState } from 'react';
import { Check, PencilLine, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import type { WorkChangeVisual } from '@weldsuite/app-api-client/schemas/chat-visuals';
import { Button } from '@weldsuite/ui/components/button';
import { fill } from '../visuals/fill';
import { setChangeState, useChangeState } from './change-state';
import type { ChangeOutcome } from './sheet-places';
import { useWork } from './work-context';
import { changedCells, getWorkStrings } from './work-text';

function refusal(outcome: Exclude<ChangeOutcome, 'done'>): string {
  const t = getWorkStrings();
  return { 'changed-since': t.changedSince, 'read-only': t.readOnly, gone: t.gone }[outcome];
}

/**
 * The cells an agent changed in one go, with the way back: undone and done
 * again from the chat, as the person's own edit. What the agent added on its
 * own idea (`proposal`) asks to be kept or taken out.
 */
export function WorkChangeLine({ changes }: Readonly<{ changes: readonly WorkChangeVisual[] }>) {
  const t = getWorkStrings();
  const work = useWork();
  const [busy, setBusy] = useState(false);
  const [first] = changes;
  const id = first?.changeId ?? '';
  const state = useChangeState(id);
  if (!first) return null;
  const cells = changedCells(changes);
  const canUndo = !!work && changes.every((change) => change.before && change.after);
  const proposal = changes.some((change) => change.proposal);

  const put = async (to: 'before' | 'after') => {
    if (!work) return;
    setBusy(true);
    const outcome = await work.putBack(changes, to);
    setBusy(false);
    if (outcome === 'done') setChangeState(id, to === 'before' ? 'undone' : null);
    else toast.error(refusal(outcome));
  };

  const undone = state === 'undone';
  const asks = proposal && !state;
  let line = t.changed;
  if (undone) line = proposal ? t.takenOut : t.putBack;
  else if (asks) line = t.proposed;
  else if (proposal) line = t.kept;
  const DecidedIcon = undone ? Undo2 : Check;
  const Icon = state ? DecidedIcon : PencilLine;

  return (
    <div className="not-prose my-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground" data-visual-type="work-change">
      <Icon className="size-3.5 shrink-0 text-agent" aria-hidden="true" />
      {work ? (
        <button
          type="button"
          className="min-w-0 truncate text-left hover:text-foreground"
          onClick={() => work.pointAt({ kind: 'sheet', id: first.id, title: first.title }, { cells: changes })}
        >
          {fill(line, { cells })}
        </button>
      ) : (
        <span>{fill(line, { cells })}</span>
      )}
      {canUndo && asks && (
        <span className="flex gap-1.5">
          <Button size="sm" className="h-7 px-2.5 text-xs" disabled={busy} onClick={() => setChangeState(id, 'kept')}>
            {t.keep}
          </Button>
          <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" disabled={busy} onClick={() => void put('before')}>
            {t.takeOut}
          </Button>
        </span>
      )}
      {canUndo && !asks && (
        <button
          type="button"
          disabled={busy}
          className="font-medium text-foreground underline underline-offset-[3px] disabled:opacity-60"
          onClick={() => void put(undone ? 'after' : 'before')}
        >
          {undone ? t.redo : t.undo}
        </button>
      )}
    </div>
  );
}
