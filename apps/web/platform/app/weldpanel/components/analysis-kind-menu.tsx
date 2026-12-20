/**
 * The report types as menu entries, each with its icon and what it answers:
 * Reports' New report menu (links to the empty builders) and the type switcher
 * at the start of a builder's toolbar (`ReportTypeSwitcher`), which takes the
 * draft's events and filters along to the new type.
 */

import { ArrowLeft, Check, ChevronDown } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@weldsuite/ui/components/dropdown-menu';
import { useI18n } from '@/lib/i18n/provider';
import { Link, useRouter } from '@/lib/router';
import { ANALYSIS_ICONS, ANALYSIS_KINDS, stashCarryOver, type AnalysisDraft, type AnalysisKind } from '../lib/analysis-kinds';
import { REPORT_BUILDER_PATHS, reportBuilderHref } from '../lib/links';

const REPORTS_HREF = '/weldpanel/reports';

function KindEntry({ kind, current }: Readonly<{ kind: AnalysisKind; current?: boolean }>) {
  const { t } = useI18n();
  const Icon = ANALYSIS_ICONS[kind];
  return (
    <>
      <Icon className="mt-0.5 text-muted-foreground" aria-hidden="true" />
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="font-medium">{t.weldpanel.analytics.kinds[kind]}</span>
        <span className="text-xs text-muted-foreground">{t.weldpanel.analytics.reports.kindDescriptions[kind]}</span>
      </span>
      {current && <Check className="mt-0.5" aria-hidden="true" />}
    </>
  );
}

/** One entry per type: a link to its builder, or `onPick` when given. */
export function AnalysisKindMenuItems({ current, onPick }: Readonly<{ current?: AnalysisKind; onPick?: (kind: AnalysisKind) => void }>) {
  return (
    <>
      {ANALYSIS_KINDS.map((kind) =>
        onPick ? (
          <DropdownMenuItem key={kind} className="items-start gap-3" role="menuitemradio" aria-checked={kind === current} onSelect={() => onPick(kind)}>
            <KindEntry kind={kind} current={kind === current} />
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem key={kind} asChild className="items-start gap-3">
            <Link href={reportBuilderHref(kind)}>
              <KindEntry kind={kind} />
            </Link>
          </DropdownMenuItem>
        ),
      )}
    </>
  );
}

/** Back to Reports, and the report's type: switching keeps its events and filters. */
export function ReportTypeSwitcher({ draft }: Readonly<{ draft: AnalysisDraft }>) {
  const { t } = useI18n();
  const tr = t.weldpanel.analytics.reports;
  const router = useRouter();
  const kind = draft.kind;
  const Icon = ANALYSIS_ICONS[kind];
  const label = t.weldpanel.analytics.kinds[kind];

  return (
    <div className="flex items-center gap-2">
      <Button asChild variant="ghost" size="icon" className="size-8" aria-label={tr.backToReports}>
        <Link href={REPORTS_HREF}>
          <ArrowLeft />
        </Link>
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" aria-label={`${tr.kindLabel}: ${label}`}>
            <Icon />
            {label}
            <ChevronDown />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-80">
          <AnalysisKindMenuItems
            current={kind}
            onPick={(next) => {
              if (next === kind) return;
              stashCarryOver(draft, next);
              router.push(REPORT_BUILDER_PATHS[next]);
            }}
          />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
