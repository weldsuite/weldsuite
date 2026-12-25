'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Copy, Loader2, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { Switch } from '@weldsuite/ui/components/switch';
import { Label } from '@weldsuite/ui/components/label';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@weldsuite/ui/components/table';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import { useCan } from '@weldsuite/permissions/react';
import { useMailAppSettings } from '@/hooks/queries/use-app-settings-queries';
import {
  useCreateMailDomain,
  useDeleteMailDomain,
  useOwnMailDomainsAllowed,
  usePublishMailDomainDns,
  useUpdateMailDomain,
  useVerifyMailDomain,
} from '@/hooks/queries/use-mail-queries';
import { getTranslations, type TranslationNamespaces } from '@/lib/i18n';
import { isFeatureAvailable } from '@/lib/edition';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { DmarcPanel } from './dmarc-panel';
import { RecordStatus, ZoneNotes, hasZoneProblem, missesFromZone } from './weldhost-records';
import type { MailDnsRecord, MailDomainRow } from '@weldsuite/app-api-client/domains/mail-domains';
import { createMailDomainSchema } from '@weldsuite/app-api-client/schemas/mail-domains';
import { isSharedWeldMailDomain } from '@weldsuite/app-api-client/schemas/outbound-mail';
import type { EmailAccount } from '../accounts/email-accounts-list';
import { SettingsTabListSkeleton } from '../../skeletons';

type DomainLabels = TranslationNamespaces['settings']['weldmail']['domains'];

function isCustomMailDomain(domainName: string): boolean {
  return !isSharedWeldMailDomain(domainName);
}

function accountHost(email: string): string {
  return email.split('@')[1]?.toLowerCase() ?? '';
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

export default function MailDomainsSettingsPage() {
  const { data, isLoading } = useMailAppSettings();
  const ts = getTranslations('settings');
  const td = ts.weldmail.domains;
  const updateDomain = useUpdateMailDomain();
  const ownDomainsAllowed = useOwnMailDomainsAllowed();
  const [pendingId, setPendingId] = useState<string | null>(null);

  const accounts = data?.accounts ?? [];
  const customDomains = useMemo(
    () => (data?.domains ?? []).filter((d) => isCustomMailDomain(d.domainName)),
    [data?.domains],
  );

  async function saveCatchAll(
    domain: MailDomainRow,
    patch: { catchAllEnabled?: boolean; catchAllAccountId?: string | null },
  ) {
    setPendingId(domain.id);
    try {
      await updateDomain.mutateAsync({ id: domain.id, data: patch });
      toast.success(td.messages.updated);
    } catch (err) {
      toast.error(errorMessage(err, td.messages.updateFailed));
    } finally {
      setPendingId(null);
    }
  }

  if (isLoading) return <SettingsTabListSkeleton />;

  // A mail domain is added and checked here: it need not be a WeldHost zone,
  // and the customer publishes its records at their own DNS provider (ADR
  // MAIL-010, MAIL-011). When WeldHost keeps the zone, WeldMail adds them
  // there (ADR MAIL-019).
  return (
    <div className="space-y-4">
      {ownDomainsAllowed ? (
        <>
          <p className="text-sm text-muted-foreground">{td.selfServedDescription}</p>
          <AddDomainForm labels={td} />
        </>
      ) : (
        <InfoBanner>{td.notInPlan}</InfoBanner>
      )}
      {customDomains.length === 0 ? (
        <div className="overflow-clip rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{td.addLabel}</TableHead>
                <TableHead>{td.columns.status}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow>
                <TableCell colSpan={2} className="h-24 text-center text-sm text-muted-foreground">
                  {td.noDomains}
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </div>
      ) : (
        <ul className="divide-y rounded-lg border">
          {customDomains.map((domain) => (
            <SelfServedDomainRow
              key={domain.id}
              domain={domain}
              accounts={accounts}
              busy={pendingId === domain.id}
              labels={td}
              onSaveCatchAll={saveCatchAll}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function AddDomainForm({ labels }: Readonly<{ labels: DomainLabels }>) {
  const canCreate = useCan('accounts:create');
  const createDomain = useCreateMailDomain();
  const [domainName, setDomainName] = useState('');

  if (!canCreate) return null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const name = domainName.trim().toLowerCase();
    if (!createMailDomainSchema.shape.domainName.safeParse(name).success) {
      toast.error(labels.invalidDomain);
      return;
    }
    // WeldMail's own domains stay with Global; the backend refuses them too.
    if (isSharedWeldMailDomain(name)) {
      toast.error(labels.weldmailDomain);
      return;
    }
    try {
      await createDomain.mutateAsync(name);
      setDomainName('');
      toast.success(labels.messages.added);
    } catch (err) {
      toast.error(errorMessage(err, labels.messages.addFailed));
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2 sm:flex-row sm:items-end">
      <div className="flex-1 space-y-1.5">
        <Label htmlFor="mail-domain-name">{labels.addLabel}</Label>
        <Input
          id="mail-domain-name"
          value={domainName}
          placeholder={labels.addPlaceholder}
          autoComplete="off"
          onChange={(e) => setDomainName(e.target.value)}
        />
      </div>
      <Button type="submit" disabled={createDomain.isPending || !domainName.trim()}>
        {createDomain.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
        {labels.add}
      </Button>
    </form>
  );
}

function SelfServedDomainRow({
  domain,
  accounts,
  busy,
  labels,
  onSaveCatchAll,
}: Readonly<{
  domain: MailDomainRow;
  accounts: EmailAccount[];
  busy: boolean;
  labels: DomainLabels;
  onSaveCatchAll: (
    domain: MailDomainRow,
    patch: { catchAllEnabled?: boolean; catchAllAccountId?: string | null },
  ) => Promise<void>;
}>) {
  const canUpdate = useCan('accounts:update');
  const canDelete = useCan('accounts:delete');
  const canEditDns = useCan('weldhost:dns:create');
  const verifyDomain = useVerifyMailDomain();
  const publishDns = usePublishMailDomainDns();
  const deleteDomain = useDeleteMailDomain();
  const verified = domain.dnsStatus === 'verified';
  // A pending domain shows what to publish; a verified one on request.
  const [showRecords, setShowRecords] = useState(!verified);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const checkButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!verified) setShowRecords(true);
  }, [verified]);

  async function check() {
    try {
      const result = await verifyDomain.mutateAsync(domain.id);
      if (result.data.dnsStatus === 'verified') toast.success(labels.messages.verified);
      else toast.info(labels.messages.stillPending);
    } catch (err) {
      toast.error(errorMessage(err, labels.messages.checkFailed));
    }
  }

  async function publish() {
    const messages = labels.weldHost.messages;
    try {
      const result = await publishDns.mutateAsync(domain.id);
      const published = result.data.dnsRecords ?? [];
      if (result.data.dnsStatus === 'verified') toast.success(labels.messages.verified);
      else if (published.some(hasZoneProblem)) toast.warning(messages.needsAttention);
      else toast.info(messages.added);
      // The button goes once every record is there; keep the focus in the row.
      if (!published.some(missesFromZone)) checkButton.current?.focus();
    } catch (err) {
      toast.error(errorMessage(err, messages.failed));
    }
  }

  async function remove() {
    try {
      await deleteDomain.mutateAsync(domain.id);
      setConfirmRemove(false);
      toast.success(labels.messages.removed);
    } catch (err) {
      toast.error(errorMessage(err, labels.messages.removeFailed));
    }
  }

  const records = domain.dnsRecords ?? [];
  // Until the ownership record resolves the server lists it alone: the mail
  // records (the MTA's DKIM key among them) come once the domain is proven.
  const ownershipOnly = records.length > 0 && records.every((r) => r.purpose === 'verification');
  // WeldHost keeps the zone for this workspace: WeldMail can add the records there.
  const inWeldHost = !!domain.weldHostDomainId;
  const misses = records.some(missesFromZone);
  const canPublish = inWeldHost && !verified && misses && canUpdate && canEditDns;

  function recordsHint(): string {
    if (inWeldHost) {
      if (!misses) return labels.weldHost.waiting;
      return canPublish ? labels.weldHost.hint : labels.weldHost.noPermission;
    }
    return ownershipOnly ? labels.ownershipHint : labels.recordsHint;
  }

  return (
    <li className="space-y-4 p-4" data-testid={`mail-domain-${domain.domainName}`}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-2">
          <p className="truncate font-medium">{domain.domainName}</p>
          <SoftBadge tone={verified ? 'success' : 'warning'}>
            {verified ? labels.statusVerified : labels.statusPending}
          </SoftBadge>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {records.length > 0 && verified && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setShowRecords((v) => !v)}
            >
              {showRecords ? labels.hideRecords : labels.showRecords}
            </Button>
          )}
          {canPublish && (
            <Button type="button" size="sm" disabled={publishDns.isPending} onClick={publish}>
              {publishDns.isPending ? (
                <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Plus className="mr-1 h-4 w-4" aria-hidden="true" />
              )}
              {labels.weldHost.publish}
            </Button>
          )}
          {canUpdate && (
            <Button
              ref={checkButton}
              type="button"
              variant="outline"
              size="sm"
              disabled={verifyDomain.isPending}
              onClick={check}
            >
              {verifyDomain.isPending ? (
                <Loader2 className="mr-1 h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="mr-1 h-4 w-4" />
              )}
              {labels.check}
            </Button>
          )}
          {canDelete && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-destructive hover:text-destructive"
              onClick={() => setConfirmRemove(true)}
            >
              <Trash2 className="mr-1 h-4 w-4" />
              {labels.remove}
            </Button>
          )}
        </div>
      </div>

      {showRecords && records.length > 0 && (
        <div className="space-y-2">
          {!verified && <p className="text-sm text-muted-foreground">{recordsHint()}</p>}
          <ZoneNotes domain={domain} labels={labels} />
          <DnsRecordsTable records={records} labels={labels} />
        </div>
      )}

      {verified && (
        <CatchAllSettings
          domain={domain}
          accounts={accounts}
          busy={busy}
          labels={labels}
          onSave={onSaveCatchAll}
          heading={labels.catchAll}
        />
      )}

      {verified && isFeatureAvailable('mail-dmarc-reports') && (
        <DmarcPanel domain={domain} labels={labels} />
      )}

      <ConfirmDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title={labels.removeTitle.replace('{domain}', domain.domainName)}
        description={labels.removeDescription}
        confirmLabel={labels.remove}
        variant="destructive"
        loading={deleteDomain.isPending}
        onConfirm={remove}
      />
    </li>
  );
}

function DnsRecordsTable({
  records,
  labels,
}: Readonly<{ records: MailDnsRecord[]; labels: DomainLabels }>) {
  const purposeLabel = (purpose: MailDnsRecord['purpose']) =>
    purpose && purpose in labels.purposes
      ? labels.purposes[purpose as keyof DomainLabels['purposes']]
      : '';

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(labels.messages.copied);
    } catch {
      // Clipboard access denied: the value stays selectable in the table.
    }
  }

  const dmarc = records.find((r) => r.purpose === 'dmarc')?.dmarc;

  return (
    <div className="space-y-3">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{labels.columns.purpose}</TableHead>
            <TableHead>{labels.columns.type}</TableHead>
            <TableHead>{labels.columns.name}</TableHead>
            <TableHead>{labels.columns.value}</TableHead>
            <TableHead>{labels.columns.priority}</TableHead>
            <TableHead>{labels.columns.status}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {records.map((record) => (
            <TableRow key={`${record.type}-${record.name}-${record.purpose ?? ''}`}>
              <TableCell className="whitespace-nowrap">{purposeLabel(record.purpose)}</TableCell>
              <TableCell className="font-mono text-xs">{record.type}</TableCell>
              <TableCell className="max-w-[220px] whitespace-normal break-all font-mono text-xs">
                {record.name}
              </TableCell>
              <TableCell className="max-w-[320px] whitespace-normal">
                <div className="flex items-start gap-1">
                  <span className="break-all font-mono text-xs">{record.value}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-6 shrink-0"
                    aria-label={labels.copy}
                    onClick={() => copy(record.value)}
                  >
                    <Copy className="size-3.5" />
                  </Button>
                </div>
              </TableCell>
              <TableCell className="font-mono text-xs">{record.priority ?? ''}</TableCell>
              <TableCell className="whitespace-nowrap">
                <RecordStatus record={record} labels={labels} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {dmarc?.state === 'multiple' && (
        <InfoBanner variant="warning" data-testid="dmarc-multiple">
          {labels.dmarcRecord.multiple}
        </InfoBanner>
      )}
      {dmarc?.state === 'invalid' && (
        <InfoBanner variant="warning" data-testid="dmarc-invalid">
          {labels.dmarcRecord.invalid}
        </InfoBanner>
      )}
      {dmarc?.state === 'ok' && !dmarc.reportsToWeldSuite && (
        <InfoBanner variant="info" data-testid="dmarc-not-reporting">
          {labels.dmarcRecord.notReporting}
        </InfoBanner>
      )}
      {dmarc && <p className="text-xs text-muted-foreground">{labels.dmarcRecord.neverSecond}</p>}
    </div>
  );
}

function CatchAllSettings({
  domain,
  accounts,
  busy,
  labels,
  onSave,
  heading,
}: Readonly<{
  domain: MailDomainRow;
  accounts: EmailAccount[];
  busy: boolean;
  /** The block's title; the domain's name where nothing above names it. */
  heading?: string;
  labels: {
    catchAll: string;
    catchAllHint: string;
    mailbox: string;
    mailboxPlaceholder: string;
    enableNeedsMailbox: string;
  };
  onSave: (
    domain: MailDomainRow,
    patch: { catchAllEnabled?: boolean; catchAllAccountId?: string | null },
  ) => Promise<void>;
}>) {
  const domainAccounts = accounts.filter(
    (a) => accountHost(a.email) === domain.domainName.toLowerCase() && a.status !== 'inactive',
  );
  const [draftAccountId, setDraftAccountId] = useState(domain.catchAllAccountId ?? '');

  useEffect(() => {
    setDraftAccountId(domain.catchAllAccountId ?? '');
  }, [domain.catchAllAccountId]);

  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 space-y-1">
        <p className="font-medium truncate">{heading ?? domain.domainName}</p>
        <p className="text-sm text-muted-foreground">{labels.catchAllHint}</p>
      </div>

      <div className="flex flex-col gap-3 sm:items-end sm:min-w-[240px]">
        <div className="flex items-center gap-2">
          <Switch
            id={`catch-all-${domain.id}`}
            checked={domain.catchAllEnabled}
            disabled={busy || (domainAccounts.length === 0 && !domain.catchAllEnabled)}
            onCheckedChange={async (checked) => {
              if (checked && !draftAccountId) {
                toast.error(labels.enableNeedsMailbox);
                return;
              }
              await onSave(domain, {
                catchAllEnabled: checked,
                catchAllAccountId: checked ? draftAccountId : null,
              });
              if (!checked) setDraftAccountId('');
            }}
          />
          <Label htmlFor={`catch-all-${domain.id}`}>{labels.catchAll}</Label>
        </div>

        <div className="w-full sm:w-[240px] space-y-1.5">
          <Label className="text-xs text-muted-foreground">{labels.mailbox}</Label>
          <Select
            value={draftAccountId || undefined}
            disabled={busy || domainAccounts.length === 0}
            onValueChange={async (accountId) => {
              setDraftAccountId(accountId);
              await onSave(domain, {
                catchAllAccountId: accountId,
                ...(domain.catchAllEnabled ? { catchAllEnabled: true } : {}),
              });
            }}
          >
            <SelectTrigger>
              <SelectValue placeholder={labels.mailboxPlaceholder} />
            </SelectTrigger>
            <SelectContent>
              {domainAccounts.map((account) => (
                <SelectItem key={account.id} value={account.id}>
                  {account.email}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
    </div>
  );
}
