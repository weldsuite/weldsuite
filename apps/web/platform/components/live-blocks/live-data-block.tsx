import { lazy, Suspense, useState } from 'react';
import { useIsFetching, useQueryClient, type Query } from '@tanstack/react-query';
import { FileQuestion, Lock, Settings2, TriangleAlert } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import {
  LiveBlock,
  LiveBlockMessage,
  LiveBlockSkeleton,
  LiveBlockTable,
} from '@weldsuite/ui/components/live-block';
import {
  parseLiveBlockRef,
  serializeLiveBlockRef,
  type LiveBlockRef,
  type LiveBlockType,
  type LiveTable,
} from '@weldsuite/app-api-client/schemas/live-blocks';
import type { PanelReportDto } from '@weldsuite/app-api-client/schemas/weldpanel-objects';
import { weldpanelKeys } from '@/hooks/queries/use-weldpanel-queries';
import { isFeatureAvailable } from '@/lib/edition';
import { useI18n } from '@/lib/i18n/provider';
import { useWorkspaceHref } from '@/lib/workspace-url-rewrite';
import { formatLiveTable, isNumeric, rowsShownNote } from './format';
import { LIVE_BLOCK_ICONS } from './icons';
import { LiveSourcePicker } from './live-source-picker';
import { focusNextPicker } from './picker-focus';
import { liveFailureOf, liveRecordPath, liveSourcePath, type LiveFailure } from './sources';
import { getLiveBlockStrings, getSheetDataStrings } from './strings';
import { useLiveSource } from './use-live-source';

// The charts are heavy and most documents have none.
const ReportView = lazy(() =>
  import('@/app/weldpanel/components/report-view').then((module) => ({ default: module.ReportView })),
);

export interface LiveDataBlockProps {
  type: LiveBlockType;
  /** The stored reference; empty until a source is picked. */
  source: string;
  /** Saves a picked reference. Without it the block is read-only. */
  onSourceChange?: (source: string) => void;
  /** Take the height of the element around it and scroll inside, instead of growing with the data. */
  fill?: boolean;
  /** Its buttons are left out where the block cannot be clicked right now (on a whiteboard, until it is used). */
  hideActions?: boolean;
}

/**
 * A live block: a reference stored in a document, drawn with the data the
 * reader may see right now. The editor around it only stores `source`.
 */
export function LiveDataBlock({ type, source, onSourceChange, fill, hideActions }: Readonly<LiveDataBlockProps>) {
  const t = getLiveBlockStrings();
  const [picking, setPicking] = useState(false);

  if (onSourceChange && (picking || !source)) {
    return (
      <LiveSourcePicker
        type={type}
        icon={LIVE_BLOCK_ICONS[type]}
        fill={fill}
        onPick={(ref) => {
          setPicking(false);
          onSourceChange(serializeLiveBlockRef(ref));
        }}
        onCancel={source ? () => setPicking(false) : undefined}
      />
    );
  }
  if (!source) return null;

  const change = onSourceChange && !hideActions && (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="size-7"
      aria-label={t.change}
      title={t.change}
      onClick={() => {
        focusNextPicker();
        setPicking(true);
      }}
    >
      <Settings2 className="size-3.5" />
    </Button>
  );

  const ref = parseLiveBlockRef(source);
  if (!ref) {
    return (
      <LiveBlock icon={LIVE_BLOCK_ICONS[type]} title={t.types[type]} fill={fill} actions={change}>
        <LiveBlockMessage icon={FileQuestion} title={t.unavailableTitle} description={t.unknown} />
      </LiveBlock>
    );
  }
  return <LiveSourceBlock key={source} type={type} source={ref} fill={fill} hideActions={hideActions} actions={change} />;
}

function LiveSourceBlock({
  type,
  source: ref,
  fill,
  hideActions,
  actions,
}: Readonly<{ type: LiveBlockType; source: LiveBlockRef; fill?: boolean; hideActions?: boolean; actions: React.ReactNode }>) {
  const t = getLiveBlockStrings();
  const toHref = useWorkspaceHref();
  const { data, error, isFetching, refetch } = useLiveSource(ref);
  const chart = useChartRefresh(data?.kind === 'chart' ? data.report : null);

  const failure = error ? liveFailureOf(error) : null;
  // Rows already on screen stay when a refresh fails, but not once the reader has lost access.
  const shown = failure === null || failure === 'error' ? data : undefined;

  const refresh = () => {
    void refetch();
    chart.refresh();
  };

  let title = t.types[type];
  let meta: string | undefined;
  if (shown?.kind === 'table') {
    title = shown.table.title;
    if (shown.table.totalCount !== null) meta = String(shown.table.totalCount);
  } else if (shown?.kind === 'chart') {
    title = shown.report.name;
  }

  let body: React.ReactNode;
  if (shown?.kind === 'table') body = <TableBody table={shown.table} />;
  else if (shown?.kind === 'chart') body = <ChartBody report={shown.report} />;
  else if (failure) body = <Failure failure={failure} onRetry={refresh} />;
  else body = <LiveBlockSkeleton label={t.loading} />;

  return (
    <LiveBlock
      icon={LIVE_BLOCK_ICONS[type]}
      title={title}
      meta={meta}
      fill={fill}
      openHref={shown && !hideActions ? toHref(liveSourcePath(ref, shown)) : undefined}
      openLabel={t.open}
      onRefresh={hideActions ? undefined : refresh}
      refreshLabel={t.refresh}
      refreshing={isFetching || chart.refreshing}
      actions={actions}
    >
      {body}
    </LiveBlock>
  );
}

function Failure({ failure, onRetry }: Readonly<{ failure: LiveFailure; onRetry: () => void }>) {
  const t = getLiveBlockStrings();
  if (failure === 'noAccess') return <LiveBlockMessage icon={Lock} title={t.noAccessTitle} description={t.noAccess} />;
  if (failure === 'unavailable') {
    return <LiveBlockMessage icon={FileQuestion} title={t.unavailableTitle} description={t.unavailable} />;
  }
  return (
    <LiveBlockMessage
      icon={TriangleAlert}
      title={t.error}
      action={
        <Button type="button" size="sm" variant="outline" onClick={onRetry}>
          {t.retry}
        </Button>
      }
    />
  );
}

function TableBody({ table }: Readonly<{ table: LiveTable }>) {
  const { language } = useI18n();
  const t = getLiveBlockStrings();
  const toHref = useWorkspaceHref();
  if (table.rows.length === 0) return <LiveBlockMessage title={t.empty} />;

  const { header, rows } = formatLiveTable(table, language, t, getSheetDataStrings());
  return (
    <LiveBlockTable
      label={table.title}
      columns={table.columns.map((column, i) => ({
        key: column.key,
        label: header[i]!,
        align: isNumeric(column) ? ('end' as const) : undefined,
      }))}
      rows={table.rows.map((row, i) => {
        const path = row.id ? liveRecordPath(table.objectType, row.id) : null;
        return { key: row.id ?? String(i), href: path ? toHref(path) : undefined, cells: rows[i]! };
      })}
      footer={rowsShownNote(table, t)}
    />
  );
}

function ChartBody({ report }: Readonly<{ report: PanelReportDto }>) {
  const t = getLiveBlockStrings();
  if (!isFeatureAvailable('panel-analytics')) {
    return <LiveBlockMessage icon={FileQuestion} title={t.unavailableTitle} />;
  }
  return (
    <Suspense fallback={<LiveBlockSkeleton label={t.loading} />}>
      <ReportView report={report} className="min-w-0 overflow-x-auto p-3" />
    </Suspense>
  );
}

/** Runs a chart's report again: WeldPanel keeps a result for a minute by itself. */
function useChartRefresh(report: PanelReportDto | null) {
  const queryClient = useQueryClient();
  const projectId = report?.projectId;
  const filter = {
    queryKey: weldpanelKeys.queries(),
    predicate: (query: Query) =>
      projectId !== undefined &&
      query.isActive() &&
      query.queryKey.some((part) => (part as { projectId?: unknown } | null)?.projectId === projectId),
  };
  const refreshing = useIsFetching(filter) > 0;
  return { refreshing, refresh: () => void queryClient.invalidateQueries(filter) };
}
