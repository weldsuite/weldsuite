/**
 * Since when each deal of the stages with "Track time in stage" has been on
 * its stage. The server reads it from the deals' stage changes; a move seen on
 * this board counts from the moment it happened, because the change takes a
 * moment to reach the server's log.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { useDealStageEntries } from '@/hooks/queries/use-opportunities-queries';

interface BoardStage {
  id: string;
  deals: readonly { id: string }[];
}

interface Move {
  /** The stage the server's answer is still about. */
  from: string;
  to: string;
  at: string;
}

export function useTimeInStage(
  stages: readonly BoardStage[],
  trackedStageIds: ReadonlySet<string>,
): ReadonlyMap<string, string> {
  const placed = useMemo(
    () => stages.flatMap((stage) => stage.deals.map((deal) => ({ id: deal.id, stageId: stage.id }))),
    [stages],
  );
  const tracked = useMemo(() => placed.filter((deal) => trackedStageIds.has(deal.stageId)), [placed, trackedStageIds]);
  const entries = useDealStageEntries(
    useMemo(() => [...trackedStageIds].sort((a, b) => a.localeCompare(b)), [trackedStageIds]),
    useMemo(() => tracked.map((deal) => `${deal.id}:${deal.stageId}`).sort((a, b) => a.localeCompare(b)), [tracked]),
  );

  const seen = useRef(new Map<string, string>());
  const [moves, setMoves] = useState<ReadonlyMap<string, Move>>(() => new Map());

  useEffect(() => {
    const changed = placed.filter((deal) => {
      const before = seen.current.get(deal.id);
      return before !== undefined && before !== deal.stageId;
    });
    if (changed.length > 0) {
      const at = new Date().toISOString();
      const before = new Map(seen.current);
      setMoves((current) => {
        const next = new Map(current);
        for (const deal of changed) {
          const from = current.get(deal.id)?.from ?? before.get(deal.id)!;
          // Back where it started (a move that failed, or was undone): ask the server again.
          if (from === deal.stageId) next.delete(deal.id);
          else next.set(deal.id, { from, to: deal.stageId, at });
        }
        return next;
      });
    }
    for (const deal of placed) seen.current.set(deal.id, deal.stageId);
  }, [placed]);

  return useMemo(() => {
    const answered = new Map((entries.data ?? []).map((entry) => [entry.id, entry]));
    const since = new Map<string, string>();
    for (const deal of tracked) {
      const move = moves.get(deal.id);
      const entry = answered.get(deal.id);
      if (move?.to === deal.stageId) since.set(deal.id, move.at);
      else if (entry?.stageId === deal.stageId && entry.enteredAt) since.set(deal.id, entry.enteredAt);
    }
    return since;
  }, [tracked, entries.data, moves]);
}
