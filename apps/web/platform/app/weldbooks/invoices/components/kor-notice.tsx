/**
 * What the Dutch small-business scheme (KOR) means for the invoice being
 * written: no VAT, how close the year's turnover is to the limit, and, on the
 * invoice that passes it, that the scheme ends there.
 */

import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { useUpdateKor } from '@/hooks/queries/use-weldbooks-sales-queries';
import type { KorStatus } from '@/lib/api/domains/weldbooks-sales';
import { useI18n } from '@/lib/i18n/provider';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';

interface KorNoticeProps {
  /** The scheme on the invoice's date, this invoice left out; nothing shows while it is off. */
  kor: KorStatus | undefined;
  issueDate: string;
  /** The invoice's amount without VAT in euros; null when it is in another currency. */
  subtotal: number | null;
}

export function KorNotice({ kor, issueDate, subtotal }: Readonly<KorNoticeProps>) {
  const { t } = useI18n();
  const copy = t.weldbooksNl.kor;
  const { formatMoney, formatDate } = useWeldbooksFormat();
  const canEnd = useCan('accounts:update');
  const update = useUpdateKor();
  if (!kor?.active) return null;

  const turnover = kor.turnover + (subtotal ?? 0);
  // An earlier invoice may have passed the limit already: the scheme ends on that one's date, not on this one's.
  const passed = kor.level === 'over' && kor.crossedBy && kor.crossedBy.issueDate <= issueDate ? kor.crossedBy : null;
  const endDate = passed?.issueDate ?? issueDate;
  const fill = (text: string) =>
    text
      .replace('{year}', String(kor.year))
      .replace('{turnover}', formatMoney(turnover, 'EUR'))
      .replace('{limit}', formatMoney(kor.limit, 'EUR'))
      .replace('{number}', passed?.invoiceNumber ?? '')
      .replaceAll('{date}', formatDate(endDate));

  if (turnover > kor.limit) {
    const end = () =>
      update.mutate(
        { endDate },
        {
          onSuccess: () => toast.success(fill(copy.invoice.ended)),
          onError: (error) => toast.error(copy.saveFailed, { description: error instanceof Error ? error.message : undefined }),
        },
      );
    return (
      <InfoBanner
        variant="danger"
        title={passed ? copy.overTitle : copy.invoice.crossingTitle}
        action={
          canEnd ? (
            <Button type="button" variant="outline" size="sm" disabled={update.isPending} onClick={end}>
              {fill(copy.invoice.end)}
            </Button>
          ) : undefined
        }
      >
        {fill(passed ? copy.over : copy.invoice.crossing)}
      </InfoBanner>
    );
  }
  return kor.level === 'near' ? (
    <InfoBanner variant="warning" title={copy.invoice.nearTitle}>
      {fill(copy.invoice.near)}
    </InfoBanner>
  ) : (
    <InfoBanner variant="info">{copy.invoice.active}</InfoBanner>
  );
}
