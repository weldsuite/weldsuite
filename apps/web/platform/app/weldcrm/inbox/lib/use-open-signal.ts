import { useEffect, useMemo } from 'react';
import type { CrmSignal } from '@weldsuite/app-api-client/schemas/crm-signals';
import type { useCrmSignals } from '@/hooks/queries/use-crm-signals-queries';

/** How far down the list to look for the signal an address names. */
const PAGES_TO_SEARCH = 5;

export interface OpenSignal {
  signals: CrmSignal[];
  selected: CrmSignal | undefined;
  /** The list is still being read to find it. */
  looking: boolean;
  /** It isn't in this list: handled, snoozed or filtered out. */
  missing: boolean;
}

/**
 * The signals that are loaded and the one the address names. A reload or a
 * shared link can name one further down than the first page, so the next pages
 * are read until it turns up.
 */
export function useOpenSignal(query: ReturnType<typeof useCrmSignals>, signalId: string | undefined): OpenSignal {
  const { data, hasNextPage, isError, isFetching, isPending, isSuccess, fetchNextPage } = query;
  const signals = useMemo(() => data?.pages.flatMap((page) => page.data) ?? [], [data]);
  const selected = signals.find((signal) => signal.id === signalId);
  const lost = signalId !== undefined && !selected;
  const lookFurther = lost && hasNextPage && !isError && (data?.pages.length ?? 0) < PAGES_TO_SEARCH;

  useEffect(() => {
    if (lookFurther && !isFetching) void fetchNextPage();
  }, [lookFurther, isFetching, fetchNextPage]);

  return { signals, selected, looking: lost && (isPending || lookFurther), missing: lost && isSuccess && !lookFurther };
}
