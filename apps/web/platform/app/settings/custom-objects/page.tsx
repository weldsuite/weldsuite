'use client';

import * as React from 'react';
import { Box, Plus } from 'lucide-react';
import { useRouter } from '@/lib/router';
import { Button } from '@weldsuite/ui/components/button';
import { ListTable, type ListTableColumn } from '@weldsuite/ui/components/list-table';
import { Badge } from '@weldsuite/ui/components/badge';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { LucideDynamicIcon } from '@weldsuite/ui/components/lucide-dynamic-icon';
import { useI18n } from '@/lib/i18n/provider';
import { ReadOnlyNotice } from '@/components/settings/read-only-notice';
import { useMayChange } from '@/hooks/use-may-change';
import { useCustomObjects, type CustomObject } from '@/hooks/queries/use-custom-objects-queries';
import { CreateObjectDialog } from './create-object-dialog';

function BoxFallback() {
  return <Box className="h-5 w-5" />;
}

/**
 * WeldObjects — the object list in Settings.
 *
 * The BUILDER lives in Settings because defining an object changes the tenant's
 * schema; the objects themselves appear as their own top-level sidebar entries
 * once they're `active`, so users reach "Machines" directly rather than through
 * a WeldObjects module.
 */
export default function CustomObjectsSettingsPage() {
  const router = useRouter();
  const { t: i18n } = useI18n();
  const t = i18n.weldobjects;
  const { data: objects, isLoading, isError, refetch } = useCustomObjects();
  const canChange = useMayChange('weldobjects:manage');
  const [createOpen, setCreateOpen] = React.useState(false);

  const columns: ListTableColumn<CustomObject>[] = [
    {
      id: 'name',
      header: t.list.nameColumn,
      width: 'min-w-[200px] flex-1',
      cell: (object) => (
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border">
            <LucideDynamicIcon name={object.icon} className="h-4 w-4" fallback={<BoxFallback />} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate text-sm font-medium">{object.labelPlural}</span>
              <Badge variant={object.status === 'active' ? 'success' : 'secondary'}>
                {t.settings.status[object.status]}
              </Badge>
            </div>
            <p className="truncate text-xs text-muted-foreground">
              {object.description || `/objects/${object.slug}`}
            </p>
          </div>
        </div>
      ),
    },
    {
      id: 'fields',
      header: t.settings.fields,
      width: 'w-[90px]',
      cell: (object) => <span className="text-sm tabular-nums">{object.fieldCount ?? 0}</span>,
    },
    {
      id: 'records',
      header: t.settings.records,
      width: 'w-[90px]',
      cell: (object) => <span className="text-sm tabular-nums">{object.recordCount ?? 0}</span>,
    },
  ];

  const renderContent = () => {
    if (isLoading) {
      return (
        <div className="space-y-3">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      );
    }
    if (isError && !objects) return <ErrorState onRetry={() => void refetch()} />;
    return (
      <ListTable
        columns={columns}
        data={objects ?? []}
        // Framed like the other settings lists, and kept as a table (frame and
        // column headers) with one line inside when there is nothing to list.
        className="overflow-clip rounded-lg border [&>*:last-child]:border-b-0"
        rowKey={(object) => object.id}
        rowLabel={(object) => object.labelPlural}
        onRowClick={(object) => router.push(`/settings/custom-objects/${object.id}`)}
        emptyMessage={<span className="text-sm">{t.settings.emptyTitle}</span>}
        headerWhenEmpty
      />
    );
  };

  return (
    <div className="min-w-0 space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t.settings.title}</h1>
          <p className="text-muted-foreground">{t.settings.subtitle}</p>
        </div>
        {canChange && (
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <Plus />
            {t.settings.newObject}
          </Button>
        )}
      </div>

      {!canChange && <ReadOnlyNotice />}

      {renderContent()}

      <CreateObjectDialog open={createOpen} onOpenChange={setCreateOpen} />
    </div>
  );
}
