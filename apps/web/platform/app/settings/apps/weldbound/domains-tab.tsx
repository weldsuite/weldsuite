import { useId, useState } from 'react';
import { CheckCircle2, ChevronDown, Clock, Loader2, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import type { BoundDomain } from '@weldsuite/app-api-client/schemas/bound';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { CopyButton } from '@weldsuite/ui/components/copy-button';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@weldsuite/ui/components/table';
import { useBoundDomains, useEnableBoundDomain } from '@/hooks/queries/use-bound-queries';
import { boundErrorMessage } from '@/app/weldbound/lib/format';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { SettingsTabListSkeleton } from '../skeletons';

/** Where WeldMail adds and verifies a sender domain; WeldBound only lists them and enables one for marketing. */
const MAIL_DOMAINS_HREF = '/settings/apps/weldmail?tab=domains';
/** Sender domains: the ones WeldMail verified, with their DNS state, to enable for the marketing mail servers. */
export function DomainsTab() {
  const { t } = useI18n();
  const td = t.weldbound.settings.domains;
  const domains = useBoundDomains();

  return (
    <section aria-labelledby="bound-domains-title" className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 id="bound-domains-title" className="text-base font-semibold">
            {td.title}
          </h2>
          <p className="max-w-3xl text-sm text-muted-foreground">{td.description}</p>
          <p className="max-w-3xl text-sm text-muted-foreground">{td.manage}</p>
        </div>
        <Button asChild size="sm" variant="outline">
          <Link href={MAIL_DOMAINS_HREF}>{td.manageLink}</Link>
        </Button>
      </div>

      {domains.isPending && <SettingsTabListSkeleton header={false} />}
      {domains.isError && (
        <ErrorState message={t.weldbound.settings.loadFailed} onRetry={() => void domains.refetch()} />
      )}
      {domains.isSuccess && domains.data.length === 0 && (
        <div className="overflow-clip rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{td.columns.domain}</TableHead>
                <TableHead>{td.columns.status}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow>
                <TableCell colSpan={2} className="h-24 text-center text-sm text-muted-foreground">
                  {td.empty.title}
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </div>
      )}
      {domains.isSuccess && domains.data.length > 0 && (
        <ul className="space-y-3">
          {domains.data.map((domain) => (
            <li key={domain.id}>
              <DomainCard domain={domain} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const CHECK_TONES = { ok: 'success', pending: 'warning', missing: 'danger' } as const;

function checkState(ok: boolean, pending: boolean | undefined): keyof typeof CHECK_TONES {
  if (ok) return 'ok';
  return pending ? 'pending' : 'missing';
}

const CHECK_ICONS = { ok: CheckCircle2, pending: Clock, missing: XCircle } as const;

/** One check of a domain. `label` says the whole state; `name` is followed by it ("DMARC: Missing"). */
function CheckBadge({
  ok,
  pending,
  ...text
}: Readonly<{ ok: boolean; pending?: boolean } & ({ label: string } | { name: string })>) {
  const { t } = useI18n();
  const state = checkState(ok, pending);
  const Icon = CHECK_ICONS[state];
  return (
    <SoftBadge tone={CHECK_TONES[state]}>
      <Icon className="mr-1 h-3 w-3" aria-hidden />
      {'label' in text ? text.label : `${text.name}: ${t.weldbound.settings.domains[state]}`}
    </SoftBadge>
  );
}

function DomainCard({ domain }: Readonly<{ domain: BoundDomain }>) {
  const { t } = useI18n();
  const td = t.weldbound.settings.domains;
  const canUpdate = useCan('bound_settings:update');
  const enable = useEnableBoundDomain();
  const [showRecords, setShowRecords] = useState(!domain.verified);
  const recordsId = useId();

  const runEnable = async () => {
    try {
      await enable.mutateAsync(domain.id);
      toast.success(td.enabled);
    } catch (error) {
      toast.error(boundErrorMessage(error, t.common.labels.error));
    }
  };

  return (
    <div className="space-y-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-2">
          <h3 className="truncate text-base font-medium">{domain.domain}</h3>
          <div className="flex flex-wrap gap-2">
            <CheckBadge ok={domain.verified} pending label={domain.verified ? td.verified : td.notVerified} />
            <CheckBadge ok={domain.dkimVerified} pending name={td.dkim} />
            <CheckBadge ok={domain.dmarc} name={td.dmarc} />
            <CheckBadge
              ok={domain.marketingReady}
              pending
              label={domain.marketingReady ? td.marketingReady : td.marketingNotReady}
            />
          </div>
        </div>
        {canUpdate && (
          <div className="flex flex-wrap gap-2">
            {domain.verified && !domain.marketingReady && (
              <Button size="sm" disabled={enable.isPending} onClick={() => void runEnable()}>
                {enable.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {td.enable}
              </Button>
            )}
          </div>
        )}
      </div>

      {domain.verified && !domain.marketingReady && (
        <p className="text-sm text-muted-foreground">{td.enableHelp}</p>
      )}
      {domain.verified && !domain.dmarc && <InfoBanner variant="warning">{td.dmarcHelp}</InfoBanner>}

      {domain.records.length > 0 && (
        <div>
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={showRecords}
            aria-controls={recordsId}
            onClick={() => setShowRecords((open) => !open)}
          >
            <ChevronDown className={`mr-1.5 h-4 w-4 transition-transform ${showRecords ? 'rotate-180' : ''}`} />
            {showRecords ? td.hideRecords : td.showRecords}
          </Button>
          <div id={recordsId} hidden={!showRecords} className="mt-2 space-y-2">
            <p className="text-sm text-muted-foreground">{td.recordsHelp}</p>
            <div className="overflow-x-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{td.recordColumns.type}</TableHead>
                    <TableHead>{td.recordColumns.name}</TableHead>
                    <TableHead>{td.recordColumns.value}</TableHead>
                    <TableHead className="w-10">
                      <span className="sr-only">{td.copy}</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {domain.records.map((record, index) => (
                    <TableRow key={`${record.type}-${record.name}-${index}`}>
                      <TableCell className="whitespace-nowrap font-mono text-xs">{record.type}</TableCell>
                      <TableCell className="break-all font-mono text-xs">{record.name}</TableCell>
                      <TableCell className="max-w-md break-all font-mono text-xs">{record.value}</TableCell>
                      <TableCell>
                        <CopyButton
                          value={record.value}
                          label={td.copy}
                          copiedLabel={td.copied}
                          failedLabel={td.copyFailed}
                          variant="ghost"
                          size="icon"
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
