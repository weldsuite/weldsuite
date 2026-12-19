import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { FileUp, Upload } from 'lucide-react';
import type { BoundImport, BoundImportStatus } from '@weldsuite/app-api-client/schemas/bound';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { DashboardPage } from '@weldsuite/ui/components/page-layout';
import { BoundImportsBodySkeleton } from '@/app/weldbound/skeletons';
import { SoftBadge, type SoftTone } from '@weldsuite/ui/components/soft-badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@weldsuite/ui/components/table';
import { useBoundImports } from '@/hooks/queries/use-bound-queries';
import { useI18n } from '@/lib/i18n/provider';
import { useBoundFormat } from '../lib/format';
import { ImportDetailDialog } from './import-detail-dialog';

const STATUS_TONES: Record<BoundImportStatus, SoftTone> = {
  open: 'warning',
  completed: 'success',
  failed: 'danger',
};

/** The imports done so far; a row opens what was recorded (consent statement, counts, errors). */
export default function WeldBoundImportsPage() {
  const { t } = useI18n();
  const ti = t.weldbound.imports;
  const format = useBoundFormat();
  const canRead = useCan('bound_contacts:read');
  const canCreate = useCan('bound_contacts:create');
  const imports = useBoundImports();
  const [selected, setSelected] = useState<BoundImport | null>(null);

  if (!canRead) {
    return <EmptyState icon={FileUp} title={t.weldbound.noAccess} className="h-full" />;
  }

  const newImport = canCreate ? (
    <Button asChild size="sm">
      <Link to="/weldbound/imports/new">
        <Upload className="mr-1.5 h-4 w-4" />
        {ti.new}
      </Link>
    </Button>
  ) : undefined;

  return (
    <DashboardPage title={t.weldbound.pages.imports} description={ti.description} actions={newImport}>
      {imports.isPending && <BoundImportsBodySkeleton />}
      {imports.isError && <ErrorState message={ti.loadFailed} onRetry={() => void imports.refetch()} />}
      {imports.isSuccess && imports.data.length === 0 && (
        <EmptyState icon={FileUp} title={ti.empty.title} description={ti.empty.description} action={newImport} />
      )}
      {imports.isSuccess && imports.data.length > 0 && (
        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{ti.columns.file}</TableHead>
                <TableHead>{ti.columns.status}</TableHead>
                <TableHead className="text-right">{ti.columns.rows}</TableHead>
                <TableHead className="text-right">{ti.columns.created}</TableHead>
                <TableHead className="text-right">{ti.columns.updated}</TableHead>
                <TableHead className="text-right">{ti.columns.skipped}</TableHead>
                <TableHead className="text-right">{ti.columns.errors}</TableHead>
                <TableHead>{ti.columns.started}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {imports.data.map((item) => (
                <TableRow key={item.id}>
                  <TableCell className="font-medium">
                    <button
                      type="button"
                      onClick={() => setSelected(item)}
                      className="rounded-sm text-start hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      {item.fileName}
                    </button>
                  </TableCell>
                  <TableCell>
                    <SoftBadge tone={STATUS_TONES[item.status]}>{ti.statuses[item.status]}</SoftBadge>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{format.number(item.totalRows)}</TableCell>
                  <TableCell className="text-right tabular-nums">{format.number(item.createdCount)}</TableCell>
                  <TableCell className="text-right tabular-nums">{format.number(item.updatedCount)}</TableCell>
                  <TableCell className="text-right tabular-nums">{format.number(item.skippedCount)}</TableCell>
                  <TableCell className="text-right tabular-nums">{format.number(item.errorCount)}</TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">{format.dateTime(item.createdAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <ImportDetailDialog item={selected} onOpenChange={(open) => !open && setSelected(null)} />
    </DashboardPage>
  );
}
