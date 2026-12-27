/** What the quarterly statements besides the VAT return (OSS, EU-KOR) have in common: the page, its quarter, its table and its buttons. */

import { useId, useState } from 'react';
import { ArrowLeft, Check, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Label } from '@weldsuite/ui/components/label';
import { NativeSelect } from '@weldsuite/ui/components/native-select';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { quarterOf, type Quarter } from '@/lib/weldbooks/oss';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';

/** The current quarter and the three years a statement can still be corrected in. */
const QUARTERS_LISTED = 13;

export const CELL = 'px-3 py-2 text-left align-top font-normal';
export const AMOUNT = 'px-3 py-2 text-right align-top tabular-nums';
export const HEAD = 'font-medium';

export const errorText = (error: unknown) => (error instanceof Error ? error.message : undefined);

/** "Quarter 3 of 2026", in the reader's language. */
export function useQuarterName() {
  const { t } = useI18n();
  return ({ quarter, year }: Quarter) =>
    t.weldbooksNl.oss.quarterName.replace('{quarter}', String(quarter)).replace('{year}', String(year));
}

/** The bar's colour when a turnover is close to a limit or over it. */
export const LEVEL_COLOR: Record<'ok' | 'near' | 'over', string | undefined> = {
  ok: undefined,
  near: 'bg-amber-500',
  over: 'bg-destructive',
};

/** A table that scrolls sideways on a narrow screen, with the keyboard too. */
export function ReportTable({ labelId, children }: Readonly<{ labelId: string; children: React.ReactNode }>) {
  return (
    <div role="region" aria-labelledby={labelId} tabIndex={0} className="overflow-x-auto rounded-md border border-border">
      <table aria-labelledby={labelId} className="w-full min-w-[34rem] text-sm">
        {children}
      </table>
    </div>
  );
}

interface ReportHeadingProps {
  id: string;
  report: Quarter & { registered: boolean; filed: boolean; periodEnd: string };
  /** The figures as text for the clipboard; null when there are none. */
  text: string | null;
  isMarking: boolean;
  onMark: (
    input: Quarter & { filed: boolean },
    callbacks: { onSuccess: () => void; onError: (error: unknown) => void },
  ) => void;
}

/** The quarter's name with the buttons to copy its figures and to mark it as filed. */
export function ReportHeading({ id, report, text, isMarking, onMark }: Readonly<ReportHeadingProps>) {
  const { t } = useI18n();
  const copy = t.weldbooksNl.oss;
  const { today } = useWeldbooksFormat();
  const canFile = useCan('reports:update');
  const quarterName = useQuarterName();

  const copyFigures = async (figures: string) => {
    try {
      await navigator.clipboard.writeText(figures);
      toast.success(copy.copied);
    } catch {
      toast.error(copy.copyFailed);
    }
  };
  const setFiled = (filed: boolean) =>
    onMark(
      { year: report.year, quarter: report.quarter, filed },
      {
        onSuccess: () => toast.success(filed ? copy.markedFiled : copy.markedOpen),
        onError: (error) => toast.error(copy.markFailed, { description: errorText(error) }),
      },
    );

  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 id={id} className="text-sm font-semibold">{quarterName(report)}</h2>
      <div className="flex flex-wrap gap-2">
        {text === null ? null : (
          <Button type="button" variant="outline" size="sm" onClick={() => void copyFigures(text)}>
            <Copy className="h-4 w-4" aria-hidden />
            {copy.copy}
          </Button>
        )}
        {canFile && report.registered && report.periodEnd < today() ? (
          <Button type="button" variant="outline" size="sm" disabled={isMarking} onClick={() => setFiled(!report.filed)}>
            {report.filed ? null : <Check className="h-4 w-4" aria-hidden />}
            {report.filed ? copy.markOpen : copy.markFiled}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** When it is due, or that it was filed. */
export function DueBanner({ report, dueText }: Readonly<{ report: { filed: boolean; dueDate: string }; dueText: string }>) {
  const { t } = useI18n();
  const { formatDate } = useWeldbooksFormat();
  return (
    <InfoBanner variant={report.filed ? 'success' : 'info'}>
      {report.filed ? t.weldbooksNl.oss.filed : dueText.replace('{date}', formatDate(report.dueDate))}
    </InfoBanner>
  );
}

interface QuarterReportPageProps {
  title: string;
  description: string;
  /** What the page shows of the chosen quarter. */
  children: (quarter: Quarter) => React.ReactNode;
}

/** A page under the VAT returns for one quarter, the last finished one first. */
export function QuarterReportPage({ title, description, children }: Readonly<QuarterReportPageProps>) {
  const { t } = useI18n();
  const copy = t.weldbooksNl.oss;
  const { today } = useWeldbooksFormat();
  const day = today();
  const [back, setBack] = useState(1);
  const quarterName = useQuarterName();
  const selectId = useId();
  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto w-full max-w-5xl space-y-6 px-4 py-4 sm:px-6">
        <Link href="/weldbooks/vat" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" aria-hidden />
          {copy.back}
        </Link>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl">
            <h1 className="text-lg font-semibold">{title}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{description}</p>
          </div>
          <div className="w-full space-y-1.5 sm:w-56">
            <Label htmlFor={selectId}>{copy.quarter}</Label>
            <NativeSelect id={selectId} value={back} onChange={(event) => setBack(Number(event.target.value))}>
              {Array.from({ length: QUARTERS_LISTED }, (_, index) => (
                <option key={index} value={index}>
                  {quarterName(quarterOf(day, index))}
                </option>
              ))}
            </NativeSelect>
          </div>
        </div>
        {children(quarterOf(day, back))}
      </div>
    </div>
  );
}
