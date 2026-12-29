/**
 * Supplier, warehouse and product pickers, searched on the server: the API
 * answers at most 100 rows at a time, so a plain select could never offer the
 * rest. The chosen record keeps its name when a later search leaves it out.
 */

import { useState } from 'react';
import { Autocomplete, type AutocompleteOption } from '@weldsuite/ui/components/autocomplete';
import type { WeldstashProduct, WeldstashWarehouse } from '@weldsuite/core-api-client/schemas/weldstash';
import { cn } from '@/lib/utils';
import { useDebounce } from '@/hooks/use-debounce';
import {
  useWeldstashProduct,
  useWeldstashProducts,
  useWeldstashSupplier,
  useWeldstashSuppliers,
  useWeldstashWarehouse,
  useWeldstashWarehouses,
  type WmsSupplier,
} from '@/hooks/queries/use-weldstash-queries';

/** What one request can return. */
const PAGE = 100;

interface RecordPickerProps<T> {
  /** The chosen record's id; empty for none. */
  value: string | undefined;
  /** The id (empty for none) and, unless none, the record. */
  onChange: (id: string, record: T | undefined) => void;
  /** The chosen record's name, when the caller knows it: spares a request. */
  valueLabel?: string | null;
  /** The row for no choice ("All suppliers", "No warehouse yet"); without it a choice is cleared with ×. */
  emptyLabel?: string;
  placeholder?: string;
  /** Records left out of the choice. */
  exclude?: (record: T) => boolean;
  disabled?: boolean;
  className?: string;
  id?: string;
  'aria-label'?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean | 'true' | 'false';
}

interface RecordLookup<T> {
  useList: (params: { limit: number; search?: string }) => { data?: { data: T[] }; isFetching?: boolean };
  useOne: (id: string, enabled: boolean) => { data?: { data: T } };
  label: (record: T) => string;
}

function RecordPicker<T extends { id: string }>({
  lookup,
  value = '',
  onChange,
  valueLabel,
  emptyLabel,
  exclude,
  className,
  ...control
}: Readonly<RecordPickerProps<T> & { lookup: RecordLookup<T> }>) {
  const { useList, useOne, label } = lookup;
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search.trim(), 300);
  const [picked, setPicked] = useState<T>();

  const list = useList({ limit: PAGE, ...(debouncedSearch ? { search: debouncedSearch } : {}) });
  const rows = list.data?.data ?? [];

  const known = picked?.id === value ? picked : rows.find((row) => row.id === value);
  const one = useOne(value, !!value && !known && !valueLabel && !!list.data);
  const chosen = known ?? one.data?.data;
  const chosenLabel = chosen ? label(chosen) : valueLabel;

  const options: AutocompleteOption[] = rows
    .filter((row) => !exclude?.(row))
    .map((row) => ({ value: row.id, label: label(row) }));

  return (
    <Autocomplete
      {...control}
      // Reads as the selects beside it, not as a button.
      className={cn('font-normal', className)}
      value={value}
      options={options}
      onValueChange={(id) => {
        const record = rows.find((row) => row.id === id);
        setPicked(record);
        onChange(id, record);
      }}
      onSearchChange={setSearch}
      searching={!!list.isFetching || search.trim() !== debouncedSearch}
      selectedOption={value && chosenLabel ? { value, label: chosenLabel } : undefined}
      emptyOption={emptyLabel ? { label: emptyLabel } : undefined}
    />
  );
}

const SUPPLIERS: RecordLookup<WmsSupplier> = {
  useList: (params) => useWeldstashSuppliers(params),
  useOne: (id, enabled) => useWeldstashSupplier(id, enabled),
  label: (supplier) => supplier.name,
};

const WAREHOUSES: RecordLookup<WeldstashWarehouse> = {
  useList: (params) => useWeldstashWarehouses(params),
  useOne: (id, enabled) => useWeldstashWarehouse(id, enabled),
  label: (warehouse) => warehouse.name,
};

const PRODUCTS: RecordLookup<WeldstashProduct> = {
  useList: (params) => useWeldstashProducts(params),
  useOne: (id, enabled) => useWeldstashProduct(id, enabled),
  label: (product) => (product.sku ? `${product.name} (${product.sku})` : product.name),
};

export function SupplierPicker(props: Readonly<RecordPickerProps<WmsSupplier>>) {
  return <RecordPicker lookup={SUPPLIERS} {...props} />;
}

export function WarehousePicker(props: Readonly<RecordPickerProps<WeldstashWarehouse>>) {
  return <RecordPicker lookup={WAREHOUSES} {...props} />;
}

export function ProductPicker(props: Readonly<RecordPickerProps<WeldstashProduct>>) {
  return <RecordPicker lookup={PRODUCTS} {...props} />;
}

/** The size of the filters beside them in a list toolbar (`FilterSelect`). */
export const TOOLBAR_PICKER_CLASS = 'h-8 w-auto min-w-[8rem] max-w-[16rem]';
