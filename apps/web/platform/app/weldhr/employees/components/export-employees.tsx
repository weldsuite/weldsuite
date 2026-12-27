/** "Export" on the employee list: every employee the list finds, as a CSV file. */

import { Download, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import type { HrCustomField, HrEmployeeListItem, HrEmployeeListParams } from '@weldsuite/app-api-client/domains/weldhr';
import { useTranslations } from '@weldsuite/i18n/client';
import { Button } from '@weldsuite/ui/components/button';
import { useFetchAllHrEmployees } from '@/hooks/queries/use-weldhr-queries';
import { csvFilename, downloadCsv, type CsvRow } from '@/lib/csv';
import { csvHrFieldValue } from '../../components/custom-fields/format';
import { hrFieldLabels } from '../../components/custom-fields/custom-field-rows';
import { errorMessage } from '../../components/shared';

type Translate = ReturnType<typeof useTranslations>;

/** A heading per field; one that is taken already gets its slug too, so no column overwrites another. */
function withHeadings(taken: readonly string[], fields: readonly HrCustomField[]): { field: HrCustomField; heading: string }[] {
  const used = new Set(taken);
  return fields.map((field) => {
    const heading = used.has(field.name) ? `${field.name} (${field.slug})` : field.name;
    used.add(heading);
    return { field, heading };
  });
}

export function employeeCsvRows(employees: readonly HrEmployeeListItem[], fields: readonly HrCustomField[], t: Translate): CsvRow[] {
  const labels = hrFieldLabels(t);
  const standard = (employee: HrEmployeeListItem): CsvRow => ({
    [t('weldhr.employees.create.firstName')]: employee.firstName,
    [t('weldhr.employees.create.lastName')]: employee.lastName,
    [t('weldhr.employees.create.email')]: employee.email,
    [t('weldhr.employees.create.phone')]: employee.phone,
    [t('weldhr.employees.detail.fields.employeeNumber')]: employee.employeeNumber,
    [t('weldhr.employees.table.jobTitle')]: employee.jobTitle,
    [t('weldhr.employees.table.department')]: employee.departmentName,
    [t('weldhr.employees.table.manager')]: employee.managerName,
    [t('weldhr.employees.detail.fields.employmentType')]: t(`weldhr.status.employmentType.${employee.employmentType}`),
    [t('weldhr.employees.table.status')]: t(`weldhr.status.employee.${employee.status}`),
    [t('weldhr.employees.table.startDate')]: employee.startDate,
    [t('weldhr.employees.detail.overview.endDate')]: employee.endDate,
  });
  return employees.map((employee) => {
    const row = standard(employee);
    for (const { field, heading } of withHeadings(Object.keys(row), fields)) {
      row[heading] = csvHrFieldValue(field, employee.customFields?.[field.slug], employee.customFieldPeople, labels);
    }
    return row;
  });
}

export function ExportEmployeesButton({
  query,
  fields,
}: Readonly<{ query: Omit<HrEmployeeListParams, 'cursor' | 'limit'>; fields: readonly HrCustomField[] }>) {
  const t = useTranslations();
  const fetchAll = useFetchAllHrEmployees();

  async function exportCsv() {
    try {
      const employees = await fetchAll.mutateAsync(query);
      downloadCsv({ filename: csvFilename(t('weldhr.customFields.list.exportName')), rows: employeeCsvRows(employees, fields, t) });
    } catch (err) {
      toast.error(errorMessage(err, t('weldhr.customFields.list.exportFailed')));
    }
  }

  return (
    <Button
      size="sm"
      variant="outline"
      className="hidden @2xl:inline-flex"
      disabled={fetchAll.isPending}
      onClick={() => void exportCsv()}
    >
      {fetchAll.isPending ? <Loader2 className="animate-spin" /> : <Download />}
      {t('weldhr.customFields.list.export')}
    </Button>
  );
}
