import { useMemo, useState } from 'react';
import { ChevronsUpDown } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import { RecordPickerMenu } from '@/components/objects/_shared/record-picker-menu';
import { useCompanies } from '@/components/objects/company/use-company-data';
import { useDebounce } from '@/hooks/use-debounce';
import { useI18n } from '@/lib/i18n/provider';

export interface PickedCompany {
  id: string;
  name: string;
}

/** Search WeldCRM's companies and pick one. */
export function CompanyPicker({
  id,
  value,
  onChange,
}: Readonly<{ id: string; value: PickedCompany | null; onChange: (company: PickedCompany) => void }>) {
  const { t } = useI18n();
  const texts = t.browserPanel.save;
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const debounced = useDebounce(search.trim(), 200);
  const query = useCompanies(debounced ? { limit: 25, search: debounced } : { limit: 25 });
  const options = useMemo(
    () =>
      (query.data?.data ?? []).map((company) => ({
        id: company.id,
        name: company.displayName,
        detail: company.email || company.website,
        avatarUrl: company.avatarUrl,
      })),
    [query.data],
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button id={id} variant="outline" className="w-full justify-between font-normal">
          <span className="truncate">{value?.name ?? texts.chooseCompany}</span>
          <ChevronsUpDown className="size-4 text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-(--radix-popover-trigger-width) p-0">
        <RecordPickerMenu
          options={options}
          kind="company"
          isLoading={query.isLoading}
          loadingLabel={texts.loadingCompanies}
          emptyLabel={texts.noCompanies}
          isChecked={(option) => option.id === value?.id}
          onSelect={(option) => {
            onChange({ id: option.id, name: option.name });
            setOpen(false);
            setSearch('');
          }}
          search={{ value: search, onChange: setSearch, placeholder: texts.searchCompanies }}
        />
      </PopoverContent>
    </Popover>
  );
}
