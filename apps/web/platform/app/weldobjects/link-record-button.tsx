import * as React from 'react';
import { Link2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import type { SearchEntityType } from '@weldsuite/app-api-client/schemas/search';
import {
  RecordPickerMenu,
  type RecordPickerOption,
} from '@/components/objects/_shared/record-picker-menu';
import {
  useAttachRelated,
  useCustomObjectRecords,
  type RelatedPanel,
} from '@/hooks/queries/use-custom-objects-queries';
import { useGlobalSearch } from '@/hooks/queries/use-global-search-queries';
import { useDebounce } from '@/hooks/use-debounce';
import { useI18n } from '@/lib/i18n/provider';

const RESULT_LIMIT = 20;

/** The built-in records a relationship can point at, by the name the search has for them. */
const SEARCH_TYPES: Partial<Record<string, SearchEntityType>> = {
  company: 'customer',
  person: 'contact',
  lead: 'lead',
  opportunity: 'opportunity',
  ticket: 'ticket',
  conversation: 'conversation',
  project: 'project',
  task: 'task',
  product: 'product',
  order: 'order',
  invoice: 'invoice',
};

/** The slug of the custom object a relationship points at; undefined for a built-in record. */
function customObjectSlug(targetEntityKey: string): string | undefined {
  return targetEntityKey.startsWith('co_') ? targetEntityKey.slice('co_'.length) : undefined;
}

/**
 * Whether a record can be added to the panel. A relationship to one record
 * takes a new one only after the current link is removed: the API would
 * replace it without asking.
 */
export function canLinkMore(panel: RelatedPanel): boolean {
  const searchable = !!customObjectSlug(panel.targetEntityKey) || panel.targetEntityKey in SEARCH_TYPES;
  const toOne = panel.cardinality === 'one_to_one' || panel.cardinality === 'many_to_one';
  return searchable && !(toOne && panel.records.length > 0);
}

/** The records a relationship can be linked to, for what was typed. */
function useLinkCandidates(targetEntityKey: string, search: string, enabled: boolean) {
  const objectSlug = customObjectSlug(targetEntityKey);
  const searchType = SEARCH_TYPES[targetEntityKey];

  const objectRecords = useCustomObjectRecords(enabled ? objectSlug : undefined, {
    limit: RESULT_LIMIT,
    ...(search ? { search } : {}),
  });
  const found = useGlobalSearch(search, {
    types: searchType ? [searchType] : undefined,
    limit: RESULT_LIMIT,
    enabled: enabled && !!searchType,
  });

  if (objectSlug) {
    const options: RecordPickerOption[] = (objectRecords.data?.data ?? []).map((record) => ({
      id: record.id,
      name: record.title ?? record.id,
    }));
    return { options, isLoading: objectRecords.isLoading, needsSearch: false };
  }
  const options: RecordPickerOption[] = search
    ? (found.data?.data ?? [])
        .filter((group) => group.type === searchType)
        .flatMap((group) => group.items.map((item) => ({ id: item.id, name: item.title, detail: item.subtitle })))
    : [];
  return { options, isLoading: found.isLoading, needsSearch: !search };
}

/** "Link a record" in a relationship's panel: search the related records and pick one. */
export function LinkRecordButton({
  slug,
  recordId,
  panel,
}: Readonly<{ slug: string; recordId: string; panel: RelatedPanel }>) {
  const { t: i18n } = useI18n();
  const t = i18n.weldobjects;
  const [open, setOpen] = React.useState(false);
  const [search, setSearch] = React.useState('');
  const debounced = useDebounce(search.trim(), 200);
  const attach = useAttachRelated(slug);
  const { options, isLoading, needsSearch } = useLinkCandidates(panel.targetEntityKey, debounced, open);

  const linkedIds = new Set(panel.records.map((record) => record.id));

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) setSearch('');
  };

  const handleSelect = async (option: RecordPickerOption) => {
    try {
      await attach.mutateAsync({ recordId, linkSlug: panel.linkSlug, targetId: option.id });
      handleOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.errors.linkFailed);
    }
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={t.detail.linkRecordTo.replace('{relationship}', panel.label)}
        >
          <Link2 className="h-3.5 w-3.5" />
          {t.detail.linkRecord}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 max-w-[calc(100vw-2rem)] p-0">
        <RecordPickerMenu
          // A record cannot be linked to itself.
          options={options.filter((option) => option.id !== recordId)}
          kind={panel.targetEntityKey === 'person' ? 'person' : 'company'}
          isLoading={isLoading}
          loadingLabel={t.detail.linkSearching}
          onSelect={(option) => void handleSelect(option)}
          isChecked={(option) => linkedIds.has(option.id)}
          isDisabled={(option) => attach.isPending || linkedIds.has(option.id)}
          search={{ value: search, onChange: setSearch, placeholder: t.detail.linkSearch }}
          emptyLabel={needsSearch ? t.detail.linkTypeToSearch : t.detail.linkNoResults}
        />
      </PopoverContent>
    </Popover>
  );
}
