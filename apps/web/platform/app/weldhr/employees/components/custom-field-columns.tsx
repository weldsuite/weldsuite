/** The custom fields of employees in the employee list: its extra columns, their picker and the filters. */

import { useMemo } from 'react';
import { Columns3 } from 'lucide-react';
import type { HrCustomField, HrEmployeeListItem } from '@weldsuite/app-api-client/domains/weldhr';
import { HR_CUSTOM_FILTERS_MAX } from '@weldsuite/app-api-client/schemas/weldhr';
import { useTranslations } from '@weldsuite/i18n/client';
import { Button } from '@weldsuite/ui/components/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import type { ActiveFilter, ColumnDef, FilterConfig } from '@/components/panel-entity-list';
import { useGridViewSettings, useUpdateGridView } from '@/hooks/queries/use-settings-queries';
import { memberDisplayName, useTeamDirectory } from '@/hooks/queries/use-team-directory-queries';
import { useHrCustomFields } from '@/hooks/queries/use-weldhr-queries';
import { cn } from '@/lib/utils';
import { formatHrFieldValue } from '../../components/custom-fields/format';
import { hrFieldLabels } from '../../components/custom-fields/custom-field-rows';
import { HR_COL } from '../../components/page-kit';

/** Where each member's choice of columns is kept. */
const GRID = 'weldhr-employees';
/** A filter pill on a custom field: `custom:<slug>`, beside the list's own `department`. */
const FILTER_PREFIX = 'custom:';

/** What the filter pills ask of the server; a pill without a value yet asks nothing. */
export function customFiltersOf(filters: readonly ActiveFilter[]): string[] {
  return filters
    .filter((filter) => filter.field.startsWith(FILTER_PREFIX) && filter.value !== '')
    .map((filter) => `${filter.field.slice(FILTER_PREFIX.length)}:${filter.value}`)
    .slice(0, HR_CUSTOM_FILTERS_MAX);
}

/** How a field filters; null when it can't. The server knows "is" and, for text, "contains". */
export function filterConfigOf(
  field: Pick<HrCustomField, 'name' | 'slug' | 'fieldType' | 'options'>,
  members: FilterConfig['options'],
): FilterConfig | null {
  const base = { field: `${FILTER_PREFIX}${field.slug}`, label: field.name, options: [] };
  switch (field.fieldType) {
    case 'file':
      return null;
    case 'boolean':
      return { ...base, filterType: 'boolean' };
    case 'single_select':
    case 'multi_select':
      return { ...base, options: field.options ?? [], searchable: true, operators: ['is'] };
    case 'user_ref':
      return { ...base, options: members, searchable: true, operators: ['is'] };
    case 'date':
      return { ...base, filterType: 'date', operators: ['is'] };
    case 'number':
    case 'currency':
    case 'rating':
      return { ...base, filterType: 'number', operators: ['equals'] };
    default:
      return { ...base, filterType: 'text', operators: ['contains'] };
  }
}

export interface EmployeeCustomFields {
  /** The fields the viewer sees, in HR's order. */
  fields: HrCustomField[];
  columns: ColumnDef<HrEmployeeListItem>[];
  filterConfigs: FilterConfig[];
  isShown: (field: HrCustomField) => boolean;
  toggle: (field: HrCustomField) => void;
}

export function useEmployeeCustomFields(): EmployeeCustomFields {
  const t = useTranslations();
  const { data } = useHrCustomFields();
  const { data: saved } = useGridViewSettings(GRID);
  const saveView = useUpdateGridView();
  const { data: directory } = useTeamDirectory();

  const fields = useMemo(() => (data ?? []).filter((field) => !field.archived), [data]);
  // While a change is being saved, show it already.
  const visibility = saveView.isPending ? saveView.variables.data.columnVisibility : saved?.columnVisibility;
  const isShown = (field: HrCustomField) => visibility?.[field.slug] === true;

  const members = (directory?.data ?? []).map((member) => ({
    value: member.userId,
    label: memberDisplayName(directory?.data, member.userId) ?? member.userId,
  }));
  const labels = hrFieldLabels(t);

  return {
    fields,
    isShown,
    toggle: (field) =>
      saveView.mutate({
        gridName: GRID,
        data: {
          columnVisibility: { ...visibility, [field.slug]: !isShown(field) },
          columnWidths: saved?.columnWidths ?? {},
        },
      }),
    filterConfigs: fields.map((field) => filterConfigOf(field, members)).filter((config) => config !== null),
    columns: fields.filter(isShown).map((field) => ({
      id: `custom:${field.slug}`,
      header: field.name,
      width: cn(HR_COL.fixed, HR_COL.hideMd, 'w-[130px]'),
      render: (employee) => {
        const text = formatHrFieldValue(field, employee.customFields?.[field.slug], employee.customFieldPeople, labels);
        return (
          <span className="block truncate text-muted-foreground" title={text ?? undefined}>
            {text ?? '—'}
          </span>
        );
      },
    })),
  };
}

/** Which custom fields the list shows. Nothing without any. */
export function EmployeeColumnsMenu({ custom }: Readonly<{ custom: EmployeeCustomFields }>) {
  const t = useTranslations();
  if (custom.fields.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="outline" className="hidden @2xl:inline-flex">
          <Columns3 />
          {t('weldhr.customFields.list.columns')}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-80 overflow-y-auto">
        {custom.fields.map((field) => (
          <DropdownMenuCheckboxItem
            key={field.id}
            checked={custom.isShown(field)}
            onCheckedChange={() => custom.toggle(field)}
            // Stay open: several columns are often picked at once.
            onSelect={(event) => event.preventDefault()}
          >
            {field.name}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
