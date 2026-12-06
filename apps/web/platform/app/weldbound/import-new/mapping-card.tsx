import { useId } from 'react';
import { SectionCard } from '@weldsuite/ui/components/section-card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { Label } from '@weldsuite/ui/components/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@weldsuite/ui/components/table';
import { useI18n } from '@/lib/i18n/provider';
import type { ImportMapping } from '../lib/csv';
import { fill } from '../lib/format';

const NONE = '__none__';
const FIELDS = ['email', 'firstName', 'lastName', 'tags'] as const;
const PREVIEW_ROWS = 5;

/** Step 2: which column holds the email address, the names and the tags, with a look at the first rows. */
export function MappingCard({
  headers,
  records,
  mapping,
  onChange,
  disabled,
}: Readonly<{
  headers: readonly string[];
  records: readonly (readonly string[])[];
  mapping: ImportMapping;
  onChange: (mapping: ImportMapping) => void;
  disabled?: boolean;
}>) {
  const { t } = useI18n();
  const tm = t.weldbound.imports.wizard.mapping;
  const ids = useId();

  const columnLabel = (index: number) => headers[index]?.trim() || fill(tm.column, { number: index + 1 });

  return (
    <SectionCard title={tm.title} description={tm.description} contentClassName="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        {FIELDS.map((field) => (
          <div key={field} className="space-y-2">
            <Label htmlFor={`${ids}-${field}`}>
              {tm[field]}
              {field === 'email' && <span className="ms-1 text-destructive">*</span>}
            </Label>
            <Select
              disabled={disabled}
              value={mapping[field] === null ? NONE : String(mapping[field])}
              onValueChange={(value) => onChange({ ...mapping, [field]: value === NONE ? null : Number(value) })}
            >
              <SelectTrigger id={`${ids}-${field}`} aria-invalid={field === 'email' && mapping.email === null}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>{tm.notMapped}</SelectItem>
                {headers.map((_, index) => (
                  <SelectItem key={index} value={String(index)}>
                    {columnLabel(index)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ))}
      </div>
      {mapping.email === null && (
        <p role="alert" className="text-sm text-destructive">
          {tm.emailRequired}
        </p>
      )}
      <div className="space-y-2">
        <h3 className="text-sm font-medium">{tm.preview}</h3>
        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                {headers.map((_, index) => (
                  <TableHead key={index} className="whitespace-nowrap">
                    {columnLabel(index)}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {records.slice(0, PREVIEW_ROWS).map((record, rowIndex) => (
                <TableRow key={rowIndex}>
                  {headers.map((_, index) => (
                    <TableCell key={index} className="max-w-48 truncate">
                      {record[index] ?? ''}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </div>
    </SectionCard>
  );
}
