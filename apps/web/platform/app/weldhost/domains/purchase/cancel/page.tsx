
import { useSearchParams, useRouter } from '@/lib/router';
import { Button } from '@weldsuite/ui/components/button';
import { XCircle } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { useI18n } from '@/lib/i18n/provider';
import { useAppApi } from '@/lib/api/use-app-api';

export default function DomainPurchaseCancelPage() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { t } = useI18n();
  const tc = t.host.purchaseCancel;
  useBreadcrumbs([
    { label: t.host.title, href: '/weldhost' },
    { label: t.host.domains.title, href: '/weldhost/domains' },
    { label: tc.title },
  ]);
  const { domains } = useAppApi();
  const registrationId = searchParams.get('registration_id');
  const registrationIdsParam = searchParams.get('registration_ids');
  const abandonedRef = useRef(false);

  useEffect(() => {
    const ids = [
      ...new Set(
        [
          ...(registrationIdsParam ? registrationIdsParam.split(',') : []),
          ...(registrationId ? [registrationId] : []),
        ]
          .map((id) => id.trim())
          .filter(Boolean),
      ),
    ];
    if (ids.length === 0 || abandonedRef.current) return;
    abandonedRef.current = true;
    void domains.abandonCheckout({ registrationIds: ids }).catch(() => {
      // Best-effort: list/search already hide unpaid rows, and a later
      // checkout for the same name deletes any leftover pending_payment row.
    });
  }, [domains, registrationId, registrationIdsParam]);

  return (
    <div className="flex min-h-[60dvh] flex-col items-center justify-center gap-4 p-6 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-muted">
        <XCircle className="h-6 w-6 text-muted-foreground" />
      </div>
      <div className="max-w-md space-y-1.5">
        <h1 className="text-xl font-semibold">{tc.title}</h1>
        <p className="text-sm text-muted-foreground">{tc.noChargesDescription}</p>
        {registrationId && (
          <p className="break-all text-xs text-muted-foreground">{tc.registrationId.replace('{id}', registrationId)}</p>
        )}
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <Button variant="outline" onClick={() => router.push('/weldhost/domains')}>
          {tc.goToDomains}
        </Button>
        <Button onClick={() => router.push('/weldhost/domains/register')}>{tc.tryAgain}</Button>
      </div>
    </div>
  );
}
