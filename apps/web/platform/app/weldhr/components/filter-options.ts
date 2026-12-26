/**
 * Employee and client options for a list's filter, searched on the server: a
 * request returns at most 100 (companies) or 200 (employees), so a filter over
 * one page could not reach the rest. Spread the result into a `FilterConfig`.
 */

import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { FilterConfig } from '@/components/panel-entity-list';
import { useDebounce } from '@/hooks/use-debounce';
import { useHrEmployees } from '@/hooks/queries/use-weldhr-queries';
import { useAppApiClient } from '@/lib/api/use-app-api';

const PAGE = 100;

type SearchedOptions = Required<Pick<FilterConfig, 'searchable' | 'options' | 'onSearchChange' | 'isSearching' | 'getDisplayValue'>>;

function useSearchText() {
  const [text, setText] = useState('');
  const search = useDebounce(text.trim(), 300);
  return { search: search || undefined, setText, waiting: search !== text.trim() };
}

/** The names of every option seen so far, so a picked one keeps its name when a later search leaves it out. */
function useSeenLabels(options: FilterConfig['options']) {
  const [labels, setLabels] = useState<ReadonlyMap<string, string>>(new Map());
  if (options.some((option) => labels.get(option.value) !== option.label)) {
    setLabels(new Map([...labels, ...options.map((option) => [option.value, option.label] as const)]));
  }
  return (value: string) => labels.get(value) ?? value;
}

export function useEmployeeFilterOptions({ enabled = true }: { enabled?: boolean } = {}): SearchedOptions {
  const { search, setText, waiting } = useSearchText();
  const { data, isFetching } = useHrEmployees({ limit: PAGE, search }, { enabled });
  const options = (data?.data ?? []).map((e) => ({ value: e.id, label: e.displayName }));
  const getDisplayValue = useSeenLabels(options);
  return { searchable: true, options, onSearchChange: setText, isSearching: waiting || isFetching, getDisplayValue };
}

interface CompanyRow {
  id: string;
  displayName?: string | null;
  name?: string | null;
}

export function useCompanyFilterOptions(): SearchedOptions {
  const { search, setText, waiting } = useSearchText();
  const { getClient } = useAppApiClient();
  const { data, isFetching } = useQuery({
    queryKey: ['weldhr', 'company-options', search ?? ''],
    queryFn: async () => {
      const client = await getClient();
      const query = new URLSearchParams({ limit: String(PAGE), ...(search ? { search } : {}) });
      return client.get<{ data: CompanyRow[] }>(`/companies?${query.toString()}`);
    },
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
  const options = (data?.data ?? []).map((c) => ({ value: c.id, label: c.displayName || c.name || c.id }));
  const getDisplayValue = useSeenLabels(options);
  return { searchable: true, options, onSearchChange: setText, isSearching: waiting || isFetching, getDisplayValue };
}
