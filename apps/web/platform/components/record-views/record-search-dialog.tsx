import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { RECORD_VIEW_KINDS, type RecordViewKind, type RecordViewRef } from '@weldsuite/app-api-client/schemas/record-views';
import type { SearchResultItem } from '@weldsuite/app-api-client/schemas/search';
import { Button } from '@weldsuite/ui/components/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { Input } from '@weldsuite/ui/components/input';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { useDebounce } from '@/hooks/use-debounce';
import { useAppApi } from '@/lib/api/use-app-api';
import { cn } from '@/lib/utils';
import { SEARCH_TYPE, kindOfSearchType } from './records';

const SEARCH_DELAY_MS = 250;

export interface RecordSearchStrings {
  title: string;
  search: string;
  /** Said before anything is typed. */
  hint: string;
  empty: string;
  searchFailed: string;
  all: string;
  kindsLabel: string;
  kinds: Record<RecordViewKind, string>;
  /** The button on each result. */
  add: string;
}

interface RecordSearchDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  strings: RecordSearchStrings;
  onPick: (ref: RecordViewRef) => void;
}

/** Finds a WeldSuite record this person may see, of any kind, to put in a board or document. */
export function RecordSearchDialog({ open, onOpenChange, strings: t, onPick }: Readonly<RecordSearchDialogProps>) {
  const appApi = useAppApi();
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<RecordViewKind | null>(null);
  const term = useDebounce(q.trim(), SEARCH_DELAY_MS);
  const results = useQuery({
    queryKey: ['record-search', term, kind],
    queryFn: async () => (await appApi.search.search({ q: term, types: kind ? [SEARCH_TYPE[kind]] : RECORD_VIEW_KINDS.map((k) => SEARCH_TYPE[k]), limit: 8 })).data,
    enabled: open && term.length > 0,
    meta: { persist: false },
  });
  const items: (SearchResultItem & { kind: RecordViewKind })[] = (results.data ?? []).flatMap((group) => {
    const found = kindOfSearchType(group.type);
    return found ? group.items.map((item) => ({ ...item, kind: found })) : [];
  });

  let body: React.ReactNode;
  if (!term) body = <p className="py-4 text-center text-sm text-muted-foreground">{t.hint}</p>;
  else if (results.isFetching) {
    body = (
      <div className="flex justify-center py-4">
        <InlineSpinner />
      </div>
    );
  } else if (results.isError) body = <p className="py-4 text-center text-sm text-destructive">{t.searchFailed}</p>;
  else if (items.length === 0) body = <p className="py-4 text-center text-sm text-muted-foreground">{t.empty}</p>;
  else {
    body = (
      <ul className="divide-y">
        {items.map((item) => (
          <li key={`${item.kind}:${item.id}`} className="flex items-center gap-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{item.title}</p>
              <p className="truncate text-xs text-muted-foreground">{[t.kinds[item.kind], item.subtitle].filter(Boolean).join(' · ')}</p>
            </div>
            <Button size="sm" variant="outline" aria-label={`${t.add}: ${item.title}`} onClick={() => onPick({ kind: item.kind, id: item.id })}>
              {t.add}
            </Button>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
        </DialogHeader>
        <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={t.search} aria-label={t.search} />
        <fieldset className="flex flex-wrap gap-2" aria-label={t.kindsLabel}>
          {[null, ...RECORD_VIEW_KINDS].map((k) => (
            <button
              key={k ?? 'all'}
              type="button"
              aria-pressed={kind === k}
              onClick={() => setKind(k)}
              className={cn('rounded-full border px-3 py-1 text-xs', kind === k ? 'border-primary bg-primary/10 text-primary' : 'hover:bg-muted')}
            >
              {k ? t.kinds[k] : t.all}
            </button>
          ))}
        </fieldset>
        <div className="max-h-72 min-h-24 overflow-y-auto">{body}</div>
      </DialogContent>
    </Dialog>
  );
}
