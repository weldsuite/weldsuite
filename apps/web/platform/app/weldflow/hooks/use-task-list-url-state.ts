import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ActiveFilter } from '@/components/entity-list';
import { useDebounce } from '@/hooks/use-debounce';
import { usePathname, useRouter, useSearchParams } from '@/lib/router';
import { withQuery } from '@/lib/with-query';

const FILTER_PARAM = 'filter';
const SEARCH_PARAM = 'q';
const OPERATORS: Readonly<Record<string, string>> = { is: 'is', not: 'is not' };

/** `status:not:done`: one finished filter pill as a query value. */
function writeFilter(filter: ActiveFilter): string {
  return `${filter.field}:${filter.operator === 'is not' ? 'not' : 'is'}:${filter.value}`;
}

function readFilter(text: string, index: number): ActiveFilter | null {
  const [field, operator, ...rest] = text.split(':');
  const value = rest.join(':');
  if (!field || !value || !Object.hasOwn(OPERATORS, operator)) return null;
  return { id: `url:${index}`, field, operator: OPERATORS[operator], value };
}

const isFinished = (filter: ActiveFilter) => filter.value !== '' && Object.values(OPERATORS).includes(filter.operator);

/**
 * The filters and search of a task list, kept in the address
 * (`?filter=assignee:is:usr_1&filter=status:not:done&q=invoice`): a filtered
 * list survives a reload and Back, and can be shared as a link. A pill that is
 * still being filled in stays in component state, and other parameters (the
 * open panel) are left alone.
 */
export function useTaskListUrlState(): {
  activeFilters: ActiveFilter[];
  setActiveFilters: (next: ActiveFilter[]) => void;
  searchQuery: string;
  setSearchQuery: (next: string) => void;
  /** The search a moment after the last key, for the request. */
  debouncedSearch: string;
} {
  const query = useSearchParams().toString();
  const pathname = usePathname();
  const router = useRouter();
  const [unfinished, setUnfinished] = useState<ActiveFilter[]>([]);
  const [searchQuery, setSearchQuery] = useState(() => new URLSearchParams(query).get(SEARCH_PARAM) ?? '');
  const debouncedSearch = useDebounce(searchQuery, 250);

  // Read when writing, so a filter and a search that change together don't undo each other.
  const latest = useRef(query);
  latest.current = query;
  const write = useCallback(
    (change: (params: URLSearchParams) => void) => {
      const params = new URLSearchParams(latest.current);
      change(params);
      const next = params.toString();
      if (next === latest.current) return;
      latest.current = next;
      router.replace(withQuery(pathname, next));
    },
    [pathname, router],
  );

  const activeFilters = useMemo(() => {
    const finished = new URLSearchParams(query)
      .getAll(FILTER_PARAM)
      .map((text, index) => readFilter(text, index))
      .filter((filter): filter is ActiveFilter => filter !== null);
    return [...finished, ...unfinished];
  }, [query, unfinished]);

  const setActiveFilters = useCallback(
    (next: ActiveFilter[]) => {
      setUnfinished(next.filter((filter) => !isFinished(filter)));
      write((params) => {
        params.delete(FILTER_PARAM);
        for (const filter of next.filter(isFinished)) params.append(FILTER_PARAM, writeFilter(filter));
      });
    },
    [write],
  );

  // Followed to the plain list ("My Tasks" in the sidebar): the search field empties with the address.
  const inAddress = new URLSearchParams(query).has(SEARCH_PARAM);
  const wasInAddress = useRef(inAddress);
  useEffect(() => {
    if (wasInAddress.current && !inAddress && !new URLSearchParams(latest.current).has(SEARCH_PARAM)) setSearchQuery('');
    wasInAddress.current = inAddress;
  }, [inAddress]);

  const search = debouncedSearch.trim();
  useEffect(() => {
    write((params) => {
      if (search) params.set(SEARCH_PARAM, search);
      else params.delete(SEARCH_PARAM);
    });
  }, [search, write]);

  return { activeFilters, setActiveFilters, searchQuery, setSearchQuery, debouncedSearch };
}
