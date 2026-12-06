import { useEffect, useId, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { CheckCircle2, ChevronDown, Globe, Loader2, Plus, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import type { BoundDomain } from '@weldsuite/app-api-client/schemas/bound';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { CopyButton } from '@weldsuite/ui/components/copy-button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { FormField } from '@weldsuite/ui/components/form-field';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Input } from '@weldsuite/ui/components/input';
import { PageLoader } from '@weldsuite/ui/components/page-loader';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@weldsuite/ui/components/table';
import {
  useAddBoundDomain,
  useBoundDomains,
  useEnableBoundDomain,
  useVerifyBoundDomain,
} from '@/hooks/queries/use-bound-queries';
import { boundErrorMessage } from '@/app/weldbound/lib/format';
import { useI18n } from '@/lib/i18n/provider';

/** Sender domains: add, set the DNS records, verify, then enable for the marketing mail servers. */
export function DomainsTab() {
  const { t } = useI18n();
  const td = t.weldbound.settings.domains;
  const canCreate = useCan('bound_settings:create');
  const domains = useBoundDomains();
  const [addOpen, setAddOpen] = useState(false);

  return (
    <section aria-labelledby="bound-domains-title" className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 id="bound-domains-title" className="text-base font-semibold">
            {td.title}
          </h2>
          <p className="max-w-3xl text-sm text-muted-foreground">{td.description}</p>
        </div>
        {canCreate && (
          <Button size="sm" onClick={() => setAddOpen(true)}>
            <Plus className="mr-1.5 h-4 w-4" />
            {td.add}
          </Button>
        )}
      </div>

      {domains.isPending && <PageLoader />}
      {domains.isError && (
        <ErrorState message={t.weldbound.settings.loadFailed} onRetry={() => void domains.refetch()} />
      )}
      {domains.isSuccess && domains.data.length === 0 && (
        <EmptyState icon={Globe} title={td.empty.title} description={td.empty.description} />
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

      <AddDomainDialog open={addOpen} onOpenChange={setAddOpen} />
    </section>
  );
}

const CHECK_TONES = { ok: 'success', pending: 'warning', missing: 'danger' } as const;

function checkState(ok: boolean, pending: boolean | undefined): keyof typeof CHECK_TONES {
  if (ok) return 'ok';
  return pending ? 'pending' : 'missing';
}

function CheckBadge({ ok, label, pending }: Readonly<{ ok: boolean; label: string; pending?: boolean }>) {
  const { t } = useI18n();
  const td = t.weldbound.settings.domains;
  const Icon = ok ? CheckCircle2 : XCircle;
  const state = checkState(ok, pending);
  const status = td[state];
  return (
    <SoftBadge tone={CHECK_TONES[state]}>
      <Icon className="mr-1 h-3 w-3" aria-hidden />
      {label}
      <span className="sr-only">: {status}</span>
    </SoftBadge>
  );
}

function DomainCard({ domain }: Readonly<{ domain: BoundDomain }>) {
  const { t } = useI18n();
  const td = t.weldbound.settings.domains;
  const canUpdate = useCan('bound_settings:update');
  const verify = useVerifyBoundDomain();
  const enable = useEnableBoundDomain();
  const [showRecords, setShowRecords] = useState(!domain.verified);
  const recordsId = useId();

  const runVerify = async () => {
    try {
      const res = await verify.mutateAsync(domain.id);
      toast[res.data.verified ? 'success' : 'info'](res.data.verified ? td.verifyDone : td.verifyPending);
    } catch (error) {
      toast.error(boundErrorMessage(error, t.common.labels.error));
    }
  };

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
            <CheckBadge ok={domain.verified} pending label={td.verified} />
            <CheckBadge ok={domain.dkimVerified} pending label={td.dkim} />
            <CheckBadge ok={domain.dmarc} label={td.dmarc} />
            <CheckBadge ok={domain.marketingReady} pending label={td.marketingReady} />
          </div>
        </div>
        {canUpdate && (
          <div className="flex flex-wrap gap-2">
            {!domain.verified && (
              <Button variant="outline" size="sm" disabled={verify.isPending} onClick={() => void runVerify()}>
                {verify.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {td.verify}
              </Button>
            )}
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

function AddDomainDialog({
  open,
  onOpenChange,
}: Readonly<{ open: boolean; onOpenChange: (open: boolean) => void }>) {
  const { t } = useI18n();
  const td = t.weldbound.settings.domains;
  const ids = useId();
  const add = useAddBoundDomain();
  const schema = useMemo(
    () =>
      z.object({
        domain: z
          .string()
          .trim()
          .toLowerCase()
          .regex(/^(?=.{3,255}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/, td.validation.domain),
      }),
    [td],
  );
  const form = useForm<{ domain: string }>({ resolver: zodResolver(schema), defaultValues: { domain: '' } });
  const { reset } = form;

  useEffect(() => {
    if (open) reset({ domain: '' });
  }, [open, reset]);

  const submit = form.handleSubmit(async (values) => {
    try {
      await add.mutateAsync({ domain: values.domain.trim().toLowerCase() });
      toast.success(td.added);
      onOpenChange(false);
    } catch (error) {
      toast.error(boundErrorMessage(error, t.common.labels.error));
    }
  });

  return (
    <Dialog open={open} onOpenChange={(next) => (add.isPending ? undefined : onOpenChange(next))}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{td.addTitle}</DialogTitle>
          <DialogDescription>{td.addDescription}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="space-y-4">
          <FormField label={td.domain} htmlFor={`${ids}-domain`} error={form.formState.errors.domain?.message} required>
            <Input
              id={`${ids}-domain`}
              inputMode="url"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder={td.domainPlaceholder}
              aria-invalid={Boolean(form.formState.errors.domain)}
              {...form.register('domain')}
            />
          </FormField>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={add.isPending} onClick={() => onOpenChange(false)}>
              {t.common.actions.cancel}
            </Button>
            <Button type="submit" disabled={add.isPending}>
              {add.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {td.add}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
