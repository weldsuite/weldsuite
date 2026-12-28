import { useCallback } from 'react';
import { toast } from 'sonner';
import { useTranslations } from '@weldsuite/i18n/client';
import type { GridColumnDef, GridExportView } from '@/components/entity-grid';
import { exportToCSV, exportToExcel } from '@/components/entity-grid/utils/export-utils';
import {
  useFetchAllCustomObjectRecords,
  type CustomObject,
  type CustomObjectRecord,
  type RecordListParams,
} from '@/hooks/queries/use-custom-objects-queries';
import { memberDisplayName, useTeamDirectory } from '@/hooks/queries/use-team-directory-queries';

type RecordColumn = GridColumnDef<CustomObjectRecord>;

/** A choice column stores the option's value: the file gets the label the list shows. */
function withOptionLabels(column: RecordColumn): RecordColumn {
  const { selectConfig } = column;
  if (!selectConfig) return column;
  const labelOf = (value: unknown) => selectConfig[String(value)]?.label ?? value;
  return {
    ...column,
    getValue: (record) => {
      const value = column.getValue(record);
      if (value === null || value === undefined) return value;
      return Array.isArray(value) ? value.map(labelOf) : labelOf(value);
    },
  };
}

/** Exports every record of the list as it is searched, sorted and filtered, with the columns shown. */
export function useExportRecords(
  object: CustomObject | undefined,
  params: Pick<RecordListParams, 'search' | 'sort' | 'direction'>,
) {
  const t = useTranslations();
  const fetchAll = useFetchAllCustomObjectRecords(object?.slug ?? '');
  const { data: directory } = useTeamDirectory();
  const { search, sort, direction } = params;

  return useCallback(
    async (format: 'csv' | 'xlsx', view: GridExportView<CustomObjectRecord>) => {
      if (!object) return;
      try {
        const rows = view.filterRows(await fetchAll({ search, sort, direction }));
        if (rows.length === 0) {
          toast.error(t('crm.importExport.exportEmpty'));
          return;
        }
        const members = directory?.data ?? [];
        const memberNameById = Object.fromEntries(
          members.map((member) => [member.userId, memberDisplayName(members, member.userId) ?? member.userId]),
        );
        const columns = view.columns.map(withOptionLabels);
        const filename = `${object.slug}-${new Date().toISOString().slice(0, 10)}.${format}`;
        if (format === 'csv') await exportToCSV(rows, columns, filename, { memberNameById });
        else await exportToExcel(rows, columns, filename, undefined, { memberNameById });
        toast.success(
          t('crm.importExport.exportSuccess', {
            n: rows.length,
            entity: rows.length === 1 ? object.labelSingular : object.labelPlural,
          }),
        );
      } catch (error) {
        console.error('[CustomObjects] export failed:', error);
        toast.error(t('crm.importExport.exportFailed'));
      }
    },
    [object, fetchAll, search, sort, direction, directory, t],
  );
}
