/**
 * A live block as plain blocks, for a page's export: what the person who
 * exports sees at that moment, with a link to the source. A file has no
 * reader whose access could be checked, so it holds only what its maker may see.
 */

import {
  isLiveBlockType,
  parseLiveBlockRef,
  type LiveBlockType,
} from '@weldsuite/app-api-client/schemas/live-blocks';
import type { PanelReportDto } from '@weldsuite/app-api-client/schemas/weldpanel-objects';
import type { SchemaPartialBlock } from '@/components/block-editor/schema';
import type { Language } from '@/lib/i18n/locales';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { interpolate } from '@/lib/i18n/provider';
import { publicLink } from '@/lib/workspace-url-rewrite';
import { formatLiveTable } from './format';
import { liveFailureOf, liveSourcePath, loadLiveSource, type LiveSource, type LiveSourceApi } from './sources';
import { getLiveBlockStrings, getSheetDataStrings } from './strings';

/** Most rows of a chart's numbers in an export. */
const CHART_ROWS = 200;

interface SnapshotTable {
  header: string[];
  rows: string[][];
}

/** A line break inside a cell would end the row in Markdown. */
function oneLine(cell: string): string {
  return cell.replaceAll(/\s+/g, ' ').trim();
}

function tableBlock({ header, rows }: SnapshotTable): SchemaPartialBlock {
  return {
    type: 'table',
    content: { type: 'tableContent', headerRows: 1, rows: [header, ...rows].map((cells) => ({ cells: cells.map(oneLine) })) },
  };
}

/** The numbers behind a chart: a file cannot hold the drawn one as text. */
async function chartTable(api: LiveSourceApi, report: PanelReportDto): Promise<SnapshotTable> {
  const [{ parseReportSpec }, { resultCsvRows }] = await Promise.all([
    import('@/app/weldpanel/components/report-view'),
    import('@/app/weldpanel/lib/result-csv'),
  ]);
  const spec = parseReportSpec(report.spec, report.projectId);
  if (!spec) throw new Error('The saved report no longer fits');
  const rows = resultCsvRows((await api.weldpanel.query.run(spec)).data).slice(0, CHART_ROWS);
  const header = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  return { header, rows: rows.map((row) => header.map((key) => String(row[key] ?? ''))) };
}

function sourceTable(api: LiveSourceApi, source: LiveSource, language: Language): SnapshotTable | Promise<SnapshotTable> {
  if (source.kind === 'chart') return chartTable(api, source.report);
  return formatLiveTable(source.table, language, getLiveBlockStrings(), getSheetDataStrings());
}

/** The blocks that stand in for one live block; none while no source was picked. */
export async function snapshotLiveBlock(
  api: LiveSourceApi,
  block: { type: string; source: string },
  language: Language,
  now: Date,
): Promise<SchemaPartialBlock[]> {
  if (!block.source) return [];
  const t = getLiveBlockStrings();
  const type: LiveBlockType = isLiveBlockType(block.type) ? block.type : 'liveTable';
  const name = t.types[type];
  const ref = parseLiveBlockRef(block.source);
  if (!ref) return [{ type: 'paragraph', content: interpolate(t.snapshot.unavailable, { name }) }];

  try {
    const source = await loadLiveSource(api, ref);
    const table = await sourceTable(api, source, language);
    const title = source.kind === 'chart' ? source.report.name : source.table.title;
    const date = new Intl.DateTimeFormat(getIntlLocale(language), { dateStyle: 'long', timeStyle: 'short' }).format(now);
    const shown = table.rows.length;
    const more =
      source.kind === 'table' && source.table.hasMore
        ? ` · ${
            source.table.totalCount === null
              ? interpolate(t.first, { shown })
              : interpolate(t.firstOf, { shown, total: source.table.totalCount })
          }`
        : '';
    return [
      {
        type: 'paragraph',
        content: [
          { type: 'link', href: publicLink(liveSourcePath(ref, source)), content: title },
          { type: 'text', text: ` · ${interpolate(t.snapshot.taken, { date })}${more}`, styles: {} },
        ],
      },
      ...(shown > 0 ? [tableBlock(table)] : [{ type: 'paragraph', content: t.empty } as const]),
    ];
  } catch (error) {
    const failure = liveFailureOf(error);
    const text = interpolate(t.snapshot[failure === 'error' ? 'failed' : failure], { name });
    return [{ type: 'paragraph', content: [{ type: 'link', href: publicLink(liveSourcePath(ref)), content: text }] }];
  }
}
