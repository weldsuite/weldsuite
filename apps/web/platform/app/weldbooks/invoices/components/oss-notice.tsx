/**
 * What the One-Stop Shop (OSS) means for an invoice to a consumer in another
 * EU country: the VAT of their country when the company is registered, and how
 * close it is to the threshold when it is not.
 */

import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import type { OssStatus } from '@/lib/api/domains/weldbooks-sales';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { useCountryLabel } from '@/lib/weldbooks/use-country-label';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';
import { ossLevelWith } from '@/lib/weldbooks/oss';

interface OssNoticeProps {
  /** The company's state on the invoice's date, this invoice left out; undefined when the customer is no consumer abroad. */
  oss: OssStatus | undefined;
  /** The company uses the small-business scheme in the customer's country (EU-KOR): no VAT there either. */
  exempt: boolean;
  /** The customer's country. */
  country: string;
  /** The invoice's amount without VAT in euros; null when it is in another currency. */
  subtotal: number | null;
}

export function OssNotice({ oss, exempt, country, subtotal }: Readonly<OssNoticeProps>) {
  const { t } = useI18n();
  const copy = t.weldbooksNl.oss.invoice;
  const countryLabel = useCountryLabel();
  const { formatMoney } = useWeldbooksFormat();
  if (exempt) {
    return <InfoBanner variant="info">{t.weldbooksNl.euKor.invoice.replace('{country}', countryLabel(country))}</InfoBanner>;
  }
  if (!oss?.available) return null;

  const turnover = oss.turnover + (subtotal ?? 0);
  const fill = (text: string) =>
    text
      .replaceAll('{country}', countryLabel(country))
      .replace('{year}', String(oss.year))
      .replace('{turnover}', formatMoney(turnover, 'EUR'))
      .replace('{limit}', formatMoney(oss.limit ?? 0, 'EUR'));

  if (oss.registered) return <InfoBanner variant="info">{fill(copy.applies)}</InfoBanner>;

  const level = ossLevelWith(oss, subtotal ?? 0);
  if (level === 'ok') return null;
  return (
    <InfoBanner variant="warning" title={level === 'over' ? copy.overTitle : copy.nearTitle}>
      {fill(level === 'over' ? copy.over : copy.near)}{' '}
      <Link href={`/settings/legal-entities/${oss.entityId}`} className="font-medium underline underline-offset-2">
        {t.weldbooksNl.oss.register}
      </Link>
    </InfoBanner>
  );
}
