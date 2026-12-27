import { ShieldCheck } from 'lucide-react';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { SoftBadge, type SoftTone } from '@weldsuite/ui/components/soft-badge';
import { getLocale } from '@weldsuite/i18n';
import type { DomainCertificate, DomainCertificateStatus } from '@weldsuite/core-api-client/schemas/domains';
import { useDomainCertificates } from '@/hooks/queries/use-host-queries';
import { getAppName } from '@/lib/apps/app-registry';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';

const STATUS_TONE: Record<DomainCertificateStatus, SoftTone> = {
  pending: 'neutral',
  issuing: 'neutral',
  active: 'success',
  renewal_failed: 'warning',
  expired: 'danger',
  failed: 'danger',
};

function CertificateRow({ certificate }: Readonly<{ certificate: DomainCertificate }>) {
  const { t } = useI18n();
  const tc = t.host.domainDetail.certificates;
  const { hostname, app, managePath, status, expiresAt, error } = certificate;
  const date =
    expiresAt &&
    new Date(expiresAt).toLocaleDateString(getIntlLocale(getLocale()), {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });

  return (
    <li className="flex items-start justify-between gap-4 p-4">
      <div className="min-w-0 space-y-1">
        <p className="truncate font-mono text-sm font-medium">{hostname}</p>
        <p className="text-sm text-muted-foreground">
          <Link href={managePath} className="hover:underline">
            {getAppName(app, app)}
          </Link>
          {date && ` · ${(status === 'expired' ? tc.expiredOn : tc.expiresOn).replace('{date}', date)}`}
        </p>
        {error && <p className="text-sm text-muted-foreground break-words">{error}</p>}
      </div>
      <SoftBadge tone={STATUS_TONE[status]} className="shrink-0">
        {tc.status[status]}
      </SoftBadge>
    </li>
  );
}

/** The free SSL certificates of the domain's host names that apps are connected to. */
export function DomainCertificates({ domainId }: Readonly<{ domainId: string }>) {
  const { t } = useI18n();
  const tc = t.host.domainDetail.certificates;
  const { data, isPending, isError, refetch } = useDomainCertificates(domainId);

  if (isPending) return <InlineSpinner />;
  if (isError) return <ErrorState message={tc.failedToLoad} onRetry={() => void refetch()} />;
  if (data.length === 0) {
    return <EmptyState icon={ShieldCheck} title={tc.emptyTitle} description={tc.emptyDescription} />;
  }
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{tc.description}</p>
      <ul className="divide-y rounded-lg border">
        {data.map((certificate) => (
          <CertificateRow key={`${certificate.app}:${certificate.hostname}`} certificate={certificate} />
        ))}
      </ul>
    </div>
  );
}
