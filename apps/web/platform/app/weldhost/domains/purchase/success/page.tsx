
import { useEffect, useState } from 'react';
import { useSearchParams, useRouter } from '@/lib/router';
import { Button } from '@weldsuite/ui/components/button';
import { Badge } from '@weldsuite/ui/components/badge';
import {
  CheckCircle2,
  Loader2,
  AlertCircle,
  Globe,
  XCircle,
  ExternalLink,
} from 'lucide-react';
import { PageLoader } from '@weldsuite/ui/components/page-loader';
import { pollMultipleRegistrationStatuses, type DomainPurchaseStatusResponse } from '@/lib/host/domain-purchase-client';
import { useAppApi } from '@/lib/api/use-app-api';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { useI18n } from '@/lib/i18n/provider';
import type { PluralForms } from '@weldsuite/i18n/plural';
import { Trans } from '@weldsuite/i18n/trans';
import { useTranslations } from '@weldsuite/i18n/client';

type PurchaseTexts = ReturnType<typeof useI18n>['t']['host']['purchaseSuccess'];
type PurchaseExtraTexts = ReturnType<typeof useI18n>['t']['host']['purchaseSuccessExtra'];

type HeaderState = 'completed' | 'failed' | 'timedOut' | 'processing';

function getHeaderState(allCompleted: boolean, allFailed: boolean, timedOut: boolean): HeaderState {
  if (allCompleted) return 'completed';
  if (allFailed) return 'failed';
  if (timedOut) return 'timedOut';
  return 'processing';
}

const HEADER_CONTAINER_CLASS: Record<HeaderState, string> = {
  completed: 'w-14 h-14 rounded-xl bg-green-500/10',
  failed: 'w-14 h-14 rounded-xl bg-red-500/10',
  timedOut: 'w-14 h-14 rounded-xl bg-amber-500/10',
  processing: 'w-20 h-20 rounded-full bg-blue-500/10',
};

const HEADER_ICON: Record<HeaderState, React.ReactNode> = {
  completed: <CheckCircle2 className="h-7 w-7 text-green-600" />,
  failed: <XCircle className="h-7 w-7 text-red-600" />,
  timedOut: <AlertCircle className="h-7 w-7 text-amber-700" />,
  processing: <Loader2 className="h-10 w-10 text-blue-600 animate-spin" />,
};

function getHeaderTitle(state: HeaderState, ts: PurchaseTexts): string {
  switch (state) {
    case 'completed':
      return ts.registrationComplete;
    case 'failed':
      return ts.registrationFailed;
    case 'timedOut':
      return ts.registrationTimedOut;
    default:
      return ts.processingDomains;
  }
}

function getHeaderSubtitle(
  state: HeaderState,
  totalDomains: number,
  ts: PurchaseTexts,
  tse: PurchaseExtraTexts,
  plural: (count: number, forms: PluralForms) => string,
): React.ReactNode {
  switch (state) {
    case 'completed':
      return plural(totalDomains, { one: tse.domainReadySingular, other: tse.domainsReadyPlural });
    case 'failed':
      return (
        <Trans
          template={tse.failedContactSupport}
          values={{
            link: (
              <a href="https://www.weldsuite.eu/support" target="_blank" rel="noopener noreferrer" className="underline hover:text-foreground">
                {tse.failedContactSupportLink}
              </a>
            ),
          }}
        />
      );
    case 'timedOut':
      return ts.pollingTimedOut;
    default:
      return plural(totalDomains, ts.processingCount);
  }
}

const ROW_TONE: Record<string, { box: string; icon: string }> = {
  completed: { box: 'bg-green-500/10', icon: 'text-green-600' },
  failed: { box: 'bg-red-500/10', icon: 'text-red-600' },
  timeout: { box: 'bg-amber-500/10', icon: 'text-amber-700' },
};
const ROW_TONE_DEFAULT = { box: 'bg-muted', icon: 'text-muted-foreground' };

function DomainRow({
  status,
  ts,
  tse,
  statusBadge,
  onOpenDomain,
}: Readonly<{
  status: DomainPurchaseStatusResponse | undefined;
  ts: PurchaseTexts;
  tse: PurchaseExtraTexts;
  statusBadge: React.ReactNode;
  onOpenDomain: (domainId: string) => void;
}>) {
  const tone = (status && ROW_TONE[status.status]) || ROW_TONE_DEFAULT;
  const openableDomainId = status?.status === 'completed' ? status.domainId : undefined;
  return (
    <div className="p-4 flex items-center justify-between">
      <div className="flex items-center gap-3">
        <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${tone.box}`}>
          <Globe className={`h-5 w-5 ${tone.icon}`} />
        </div>
        <div>
          <p className="font-medium">{status?.domainName || ts.loadingStatus}</p>
          {status?.totalPrice && (
            <p className="text-sm text-muted-foreground">${tse.pricePerYear.replace('{price}', status.totalPrice.toFixed(2))}</p>
          )}
        </div>
      </div>
      <div className="flex items-center gap-3">
        {statusBadge}
        {openableDomainId && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onOpenDomain(openableDomainId)}
            className="rounded-lg"
          >
            <ExternalLink className="h-4 w-4" />
          </Button>
        )}
      </div>
    </div>
  );
}

export default function DomainPurchaseSuccessPage() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { domains: domainsApi } = useAppApi();
  const { t, plural } = useI18n();
  const ts = t.host.purchaseSuccess;
  const tse = t.host.purchaseSuccessExtra;
  const st = useTranslations();
  const registrationIdsParam = searchParams.get('registration_ids');

  const [statuses, setStatuses] = useState<Map<string, DomainPurchaseStatusResponse>>(new Map());
  const [isPolling, setIsPolling] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [registrationIds, setRegistrationIds] = useState<string[]>([]);

  useEffect(() => {
    if (!registrationIdsParam) {
      setError(st('sweep.miscB.noRegistrationIdsProvided'));
      setIsPolling(false);
      return;
    }

    const ids = registrationIdsParam.split(',').map((id: string) => id.trim()).filter(Boolean);
    if (ids.length === 0) {
      setError(st('sweep.miscB.invalidRegistrationIds'));
      setIsPolling(false);
      return;
    }

    setRegistrationIds(ids);

    const checkStatus = async (registrationId: string): Promise<DomainPurchaseStatusResponse> => {
      const res = await domainsApi.getRegistrationStatus(registrationId);
      return {
        status: res.data.status,
        domainName: res.data.domainName,
        domainId: res.data.domainId ?? undefined,
        totalPrice: res.data.totalPrice ?? undefined,
        error: res.data.failureReason ?? undefined,
      };
    };

    pollMultipleRegistrationStatuses(
      ids,
      (currentStatuses) => {
        setStatuses(new Map(currentStatuses));
      },
      checkStatus,
      60,
      3000
    )
      .then((finalStatuses) => {
        setStatuses(finalStatuses);
        setIsPolling(false);
      })
      .catch((err) => {
        console.error('Error polling registration statuses:', err);
        setError(err instanceof Error ? err.message : st('sweep.miscB.failedToCheckRegistrationStatuses'));
        setIsPolling(false);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registrationIdsParam]);

  const totalDomains = registrationIds.length;
  const completedCount = Array.from(statuses.values()).filter(s => s.status === 'completed').length;
  const failedCount = Array.from(statuses.values()).filter(s => s.status === 'failed').length;
  const timedOutCount = Array.from(statuses.values()).filter(s => s.status === 'timeout').length;
  const processingCount = totalDomains - completedCount - failedCount - timedOutCount;
  const allCompleted = completedCount === totalDomains;
  const allFailed = failedCount === totalDomains;
  const timedOut = !isPolling && timedOutCount > 0 && !allCompleted && !allFailed;
  const headerState = getHeaderState(allCompleted, allFailed, timedOut);
  useBreadcrumbs([
    { label: t.host.title, href: '/weldhost' },
    { label: t.host.domains.title, href: '/weldhost/domains' },
    { label: getHeaderTitle(headerState, ts) },
  ]);

  const getStatusBadge = (status?: string) => {
    switch (status) {
      case 'completed':
        return <Badge className="bg-green-500/10 text-green-600 border-0 rounded-sm py-1">{ts.statusBadges.registered}</Badge>;
      case 'failed':
        return <Badge className="bg-red-500/10 text-red-600 border-0 rounded-sm py-1">{ts.statusBadges.failed}</Badge>;
      case 'timeout':
        return <Badge className="bg-amber-500/10 text-amber-700 border-0 rounded-sm py-1">{ts.statusBadges.timedOut}</Badge>;
      case 'payment_complete':
      case 'registering':
        return <Badge className="bg-blue-500/10 text-blue-600 border-0 rounded-sm py-1">{ts.statusBadges.registering}</Badge>;
      default:
        return <Badge className="bg-muted text-muted-foreground border-0 rounded-sm py-1">{ts.statusBadges.processing}</Badge>;
    }
  };

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="max-w-md w-full text-center space-y-6">
          <div className="w-16 h-16 rounded-full bg-red-500/10 flex items-center justify-center mx-auto">
            <AlertCircle className="h-8 w-8 text-red-600" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{ts.somethingWentWrong}</h1>
            <p className="text-muted-foreground mt-2">{error}</p>
          </div>
          <div className="flex gap-3">
            <Button
              variant="outline"
              onClick={() => router.push('/weldhost/domains')}
              className="flex-1 rounded-lg"
            >
              {ts.goToDomains}
            </Button>
            <Button
              onClick={() => router.push('/weldhost/domains/register')}
              className="flex-1 rounded-lg"
            >
              {ts.tryAgain}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (registrationIds.length === 0) {
    return <PageLoader label={ts.loadingRegistrationStatus} />;
  }

  return (
    <div className="min-h-screen py-12 px-6">
      <div className="max-w-2xl mx-auto space-y-8">
        {/* Header */}
        <div className="text-center space-y-4">
          <div className={`flex items-center justify-center mx-auto ${HEADER_CONTAINER_CLASS[headerState]}`}>
            {HEADER_ICON[headerState]}
          </div>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">
              {getHeaderTitle(headerState, ts)}
            </h1>
            <p className="text-muted-foreground mt-1">
              {getHeaderSubtitle(headerState, totalDomains, ts, tse, plural)}
            </p>
          </div>
        </div>

        {/* Stats */}
        <div className="grid grid-cols-3 gap-4">
          <div className="px-4 py-3 rounded-lg border bg-card text-center">
            <p className="text-xl font-semibold">{completedCount}</p>
            <p className="text-sm font-medium text-muted-foreground mt-1">{ts.completed}</p>
          </div>
          <div className="px-4 py-3 rounded-lg border bg-card text-center">
            <p className="text-xl font-semibold">{timedOut ? timedOutCount : processingCount}</p>
            <p className="text-sm font-medium text-muted-foreground mt-1">{timedOut ? ts.timedOut : ts.processing}</p>
          </div>
          <div className="px-4 py-3 rounded-lg border bg-card text-center">
            <p className="text-xl font-semibold">{failedCount}</p>
            <p className="text-sm font-medium text-muted-foreground mt-1">{ts.failed}</p>
          </div>
        </div>

        {/* Domain List */}
        <div className="space-y-3">
          <h2 className="text-sm font-medium text-muted-foreground">{ts.domains}</h2>
          <div className="border rounded-lg divide-y">
            {registrationIds.map((regId) => {
              const status = statuses.get(regId);
              return (
                <DomainRow
                  key={regId}
                  status={status}
                  ts={ts}
                  tse={tse}
                  statusBadge={getStatusBadge(status?.status)}
                  onOpenDomain={(domainId) => router.push(`/weldhost/domains/${domainId}`)}
                />
              );
            })}
          </div>
        </div>

        {/* Polling Status */}
        {isPolling && !allCompleted && !allFailed && (
          <div className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>{ts.checkingStatus}</span>
          </div>
        )}

        {/* Actions */}
        <div className="flex gap-3 justify-end">
          <Button
            variant="outline"
            onClick={() => router.push('/weldhost/domains/register')}
          >
            {ts.registerMore}
          </Button>
          <Button
            onClick={() => router.push('/weldhost/domains')}
          >
            {allCompleted ? ts.viewAllDomains : ts.continueToDomains}
          </Button>
        </div>

      </div>
    </div>
  );
}
