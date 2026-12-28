
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from '@/lib/router';
import {
  Globe,
  AlertTriangle,
  Trash2,
  Copy,
  ExternalLink,
  RefreshCcw,
  Server,
  AlertCircle,
  X,
  ListCollapse,
  Settings as SettingsIcon,
  Lock,
  Building2,
  Tag,
  Clock,
  ShieldCheck,
  Shield,
  Mail,
  CircleDot,
  CornerUpRight,
  EllipsisVertical,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from '@/lib/utils';
import { useConfirmDialog } from "@weldsuite/ui/components/confirm-dialog";
import { Button } from "@weldsuite/ui/components/button";
import { Badge } from "@weldsuite/ui/components/badge";
import { Input } from "@weldsuite/ui/components/input";
import { Label } from "@weldsuite/ui/components/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@weldsuite/ui/components/select";
import { Switch } from "@weldsuite/ui/components/switch";
import { PageTabs, type PageTab } from '@weldsuite/ui/components/page-tabs';
import {
  EntityList,
  EmptyStateIllustration,
  type HeaderColumn,
  type FilterConfig,
  type ActiveFilter,
} from '@/components/entity-list';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import {
  useToggleAutoRenew,
  useCreateDnsRecord,
  useUpdateDnsRecord,
  useDeleteDnsRecord,
  useDomainForwardingAvailable,
  useDomainCertificates,
  isDnsRecordLocked,
  getDnsRecordLocks,
  type HostDnsRecord,
  type DnsRecordInput,
} from '@/hooks/queries/use-host-queries';
import { useI18n } from '@/lib/i18n/provider';
import { getLocale } from '@weldsuite/i18n';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import {
  isExternalDomainRegistrar,
  publicDomainRegistrar,
  type Domain,
  type ContactInput,
} from '@weldsuite/core-api-client/schemas/domains';
import type { DnsZone } from '@weldsuite/core-api-client/schemas/dns-zones';
import { copyText } from '@/lib/clipboard';
import { DomainCertificates } from '@/app/weldhost/components/domain-certificates';
import { hasValidCertificate } from '@/app/weldhost/lib/certificates';
import { UsedByWeldReachBadge } from '@/app/weldhost/components/used-by-weldreach-badge';
import { DomainVerificationCard } from '@/components/objects/domain/domain-verification-card';
import { dnsRecordProblems } from '@/app/weldhost/lib/dns-record-check';
import { hostErrorMessage, isManagedByWeldReach } from '@/app/weldhost/lib/weldreach';
import { isManagedDnsZone } from '@/app/weldhost/lib/dns-zone';
import { asText } from '@weldsuite/text';
import { getAppName } from '@/lib/apps/app-registry';
import { usePermissions } from '@weldsuite/permissions/react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { DomainForwards } from '@/app/weldhost/components/domain-forwards';
import { RemoveDomainDialog } from '@/app/weldhost/components/remove-domain-dialog';
import { canRemoveDomain } from '@/app/weldhost/lib/domain-removal';
import { RenewDomainDialog } from '@/app/weldhost/components/renew-domain-dialog';
import { canRenewDomain } from '@/app/weldhost/lib/domain-renewal';
import { isFeatureAvailable } from '@/lib/edition';

type DomainContact = Partial<ContactInput>;

type DetailTab = 'dns' | 'forwarding' | 'certificates' | 'nameservers' | 'settings';

interface DomainDetailContentProps {
  domain: Domain;
  dnsZone?: DnsZone | null;
  dnsRecords: HostDnsRecord[];
  dnsTemplates: unknown[];
  zoneSyncMeta?: { id: string; syncedAt: string | null; syncError: string | null } | null;
  onClose?: () => void;
  /** Help-docs preview only — initial tab / add-record form state for screenshots. */
  initialUiState?: {
    activeTab?: DetailTab;
    showAddRecord?: boolean;
  };
}

const DNS_RECORD_TYPES: DnsRecordInput['type'][] = [
  'A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS', 'SRV', 'CAA',
];

const PILL = 'inline-flex items-center h-[22px] px-2 rounded text-[12px] font-medium leading-none';

const statusPill: Record<string, { labelKey: 'statusActive' | 'statusPending' | 'statusExpired' | 'statusSuspended' | 'statusCancelled'; color: string }> = {
  active: { labelKey: 'statusActive', color: 'text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950' },
  pending: { labelKey: 'statusPending', color: 'text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950' },
  expired: { labelKey: 'statusExpired', color: 'text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950' },
  suspended: { labelKey: 'statusSuspended', color: 'text-orange-600 dark:text-orange-400 bg-orange-50 dark:bg-orange-950' },
  cancelled: { labelKey: 'statusCancelled', color: 'text-gray-600 dark:text-muted-foreground bg-gray-100 dark:bg-secondary' },
};

function parseRecordForm(form: FormData, td: ReturnType<typeof useI18n>['t']['host']['domainDetail']): DnsRecordInput | { error: string } {
  const type = asText(form.get('type') ?? '');
  const name = asText(form.get('name') ?? '').trim();
  const value = asText(form.get('value') ?? '').trim();
  const ttlRaw = asText(form.get('ttl') ?? '').trim();
  const priorityRaw = asText(form.get('priority') ?? '').trim();

  if (!DNS_RECORD_TYPES.includes(type as DnsRecordInput['type'])) return { error: td.pickRecordType };
  if (!name) return { error: td.nameRequired };
  if (!value) return { error: td.valueRequired };

  const data: DnsRecordInput = {
    type: type as DnsRecordInput['type'],
    name,
    value,
  };
  if (ttlRaw) {
    const ttl = Number(ttlRaw);
    if (!Number.isFinite(ttl) || ttl < 1 || ttl > 86400) return { error: td.ttlRange };
    data.ttl = ttl;
  }
  if (priorityRaw) {
    const priority = Number(priorityRaw);
    if (!Number.isFinite(priority) || priority < 0 || priority > 65535) {
      return { error: td.priorityRange };
    }
    data.priority = priority;
  }
  const [problem] = dnsRecordProblems({ type, name, value, hasPriority: priorityRaw !== '' }, td);
  return problem ? { error: problem.message } : data;
}

/** The Forwarding tab, on an install that forwards domains. */
function forwardingTabs(available: boolean, label: string): PageTab[] {
  return available ? [{ id: 'forwarding', label, icon: CornerUpRight }] : [];
}

export function DomainDetailContent({
  domain,
  dnsZone,
  dnsRecords,
  onClose,
  initialUiState,
}: Readonly<DomainDetailContentProps>) {
  const { t } = useI18n();
  const td = t.host.domainDetail;
  const tw = t.host.weldReach;

  const domainName = domain.fullDomain || domain.name;
  const nameservers: string[] =
    (Array.isArray(domain.nameservers) && domain.nameservers.length > 0
      ? domain.nameservers
      : (dnsZone?.externalNameservers as string[] | undefined)) || [];
  const zoneStatus = dnsZone?.status as string | undefined;

  useBreadcrumbs([
    { label: t.host.title, href: '/weldhost' },
    { label: t.host.domains.title, href: '/weldhost/domains' },
    { label: domainName }
  ]);

  const searchParams = useSearchParams();
  const [autoRenew, setAutoRenew] = useState(!!domain.autoRenew);
  const [activeTab, setActiveTab] = useState<DetailTab>(initialUiState?.activeTab ?? 'dns');
  const toggleAutoRenewMutation = useToggleAutoRenew();
  const [showAddRecord, setShowAddRecord] = useState(initialUiState?.showAddRecord ?? false);
  const [editingRecordId, setEditingRecordId] = useState<string | null>(null);
  const createDnsRecord = useCreateDnsRecord();
  const updateDnsRecord = useUpdateDnsRecord();
  const deleteDnsRecord = useDeleteDnsRecord();
  // Whether the zone is editable. Internally this is gated on having a
  // configured DNS provider; the UI never surfaces the provider name.
  const canManageDns = isManagedDnsZone(dnsZone);
  const forwardingAvailable = useDomainForwardingAvailable();

  const isExternalDomain = isExternalDomainRegistrar(domain.registrar);
  const { can, isOwner } = usePermissions();
  const canRemove = (isOwner || can('domains:delete')) && canRemoveDomain(domain);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [renewOpen, setRenewOpen] = useState(false);
  const { confirm, confirmDialog } = useConfirmDialog();
  const canRenew =
    (isOwner || can('domains:update')) && canRenewDomain(domain) && isFeatureAvailable('domain-purchase');
  const status = statusPill[domain.status] ?? statusPill.active;

  useEffect(() => {
    setAutoRenew(!!domain.autoRenew);
  }, [domain.autoRenew]);

  useEffect(() => {
    if (searchParams.get('settings_saved')) {
      toast.success(td.settingsSaved);
      window.history.replaceState({}, '', `/weldhost/domains/${domain.id}`);
    }
    if (searchParams.get('settings_error')) {
      toast.error(td.settingsError);
      window.history.replaceState({}, '', `/weldhost/domains/${domain.id}`);
    }
    if (searchParams.get('renewal') === 'success') {
      toast.success(td.renewPaymentReceived);
      window.history.replaceState({}, '', `/weldhost/domains/${domain.id}`);
    }
    if (searchParams.get('external_added')) {
      toast.success(td.externalAdded);
      window.history.replaceState({}, '', `/weldhost/domains/${domain.id}`);
    }
  }, [searchParams, domain.id, td]);

  /** The switch saves at once: a domain must not expire because a second button was missed. */
  const handleAutoRenewChange = async (enabled: boolean) => {
    setAutoRenew(enabled);
    try {
      await toggleAutoRenewMutation.mutateAsync({ domainId: domain.id, enabled });
      toast.success(td.settingsSaved);
    } catch {
      setAutoRenew(!enabled);
      toast.error(td.failedToSaveSettings);
    }
  };

  const copyToClipboard = useCallback((text: string) => {
    copyText(text, () => toast.success(td.copiedToClipboard));
  }, [td]);

  const handleAddRecord = async (formData: FormData) => {
    const parsed = parseRecordForm(formData, td);
    if ('error' in parsed) {
      toast.error(parsed.error);
      return;
    }
    try {
      await createDnsRecord.mutateAsync({ domainId: domain.id, data: parsed });
      setShowAddRecord(false);
      toast.success(td.dnsRecordAdded);
    } catch (err) {
      toast.error(hostErrorMessage(err, td.failedToAddRecord, tw));
    }
  };

  const handleUpdateRecord = useCallback(async (recordId: string, formData: FormData) => {
    const parsed = parseRecordForm(formData, td);
    if ('error' in parsed) {
      toast.error(parsed.error);
      return;
    }
    try {
      await updateDnsRecord.mutateAsync({ id: recordId, domainId: domain.id, data: parsed });
      setEditingRecordId(null);
      toast.success(td.dnsRecordUpdated);
    } catch (err) {
      toast.error(hostErrorMessage(err, td.failedToUpdateRecord, tw));
    }
  }, [td, tw, domain.id, updateDnsRecord]);

  const handleDeleteRecord = useCallback(async (record: HostDnsRecord) => {
    const confirmed = await confirm({
      title: td.deleteConfirm.replace('{type}', record.type).replace('{name}', record.name),
      confirmLabel: t.common.actions.delete,
      variant: 'destructive',
    });
    if (!confirmed) return;
    try {
      await deleteDnsRecord.mutateAsync({ id: record.id, domainId: domain.id });
      toast.success(td.dnsRecordDeleted);
    } catch (err) {
      toast.error(hostErrorMessage(err, td.failedToDeleteRecord, tw));
    }
  }, [td, tw, t, confirm, domain.id, deleteDnsRecord]);

  const tabs: PageTab[] = [
    { id: 'dns', label: td.dnsRecords, icon: ListCollapse, count: dnsRecords.length },
    ...forwardingTabs(forwardingAvailable, t.host.domainForwards.tab),
    { id: 'certificates', label: td.certificates.tab, icon: ShieldCheck },
    { id: 'nameservers', label: td.nameservers, icon: Server },
    { id: 'settings', label: td.settings, icon: SettingsIcon },
  ];

  // ---- EntityList config for the DNS records tab ----
  const dnsHeaderColumns: HeaderColumn[] = useMemo(() => [
    { id: 'type', header: td.type, width: 'w-[80px] shrink-0' },
    { id: 'name', header: td.name, width: 'hidden flex-1 min-w-0 @[760px]/list:block' },
    { id: 'value', header: td.value, width: 'hidden flex-1 min-w-0 @[760px]/list:block' },
    { id: 'ttl', header: td.ttl, width: 'flex-1 @[760px]/list:w-[80px] @[760px]/list:flex-none' },
    // Over the Edit and delete buttons, which need no heading.
    { id: 'actions', header: '', width: 'w-[70px] shrink-0' },
  ], [td]);

  const dnsFilterConfigs: FilterConfig[] = useMemo(() => [
    {
      field: 'type',
      label: td.filterType,
      options: DNS_RECORD_TYPES.map((type) => ({ value: type, label: type })),
    },
    {
      field: 'lock',
      label: td.filterLock,
      options: [
        { value: 'locked', label: td.filterLocked },
        { value: 'unlocked', label: td.filterUnlocked },
      ],
    },
  ], [td]);

  const dnsApplyFilters = useCallback((items: HostDnsRecord[], active: ActiveFilter[]) => {
    let result = items;
    for (const f of active) {
      if (!f.operator || !f.value) continue;
      if (f.field === 'type') {
        result = f.operator === 'is'
          ? result.filter((r) => r.type === f.value)
          : result.filter((r) => r.type !== f.value);
      } else if (f.field === 'lock') {
        const wantLocked = f.value === 'locked';
        result = result.filter((r) => (isDnsRecordLocked(r) || isManagedByWeldReach(r)) === wantLocked);
      }
    }
    return result;
  }, []);

  const renderDnsRow = useCallback((record: HostDnsRecord) => {
    if (editingRecordId === record.id) {
      return (
        <form
          key={record.id}
          onSubmit={(e) => { e.preventDefault(); void handleUpdateRecord(record.id, new FormData(e.currentTarget)); }}
          className="p-4 bg-muted/30 space-y-4 border-b border-border/70"
        >
          <div className="grid gap-4 md:grid-cols-5">
            <div className="space-y-2">
              <Label>{td.type}</Label>
              <Select name="type" defaultValue={record.type}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {DNS_RECORD_TYPES.map((type) => <SelectItem key={type} value={type}>{type}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>{td.name}</Label>
              <Input name="name" defaultValue={record.name} autoCapitalize="none" autoCorrect="off" spellCheck={false} required />
            </div>
            <div className="space-y-2">
              <Label>{td.value}</Label>
              <Input name="value" defaultValue={record.value} autoCapitalize="none" autoCorrect="off" spellCheck={false} required />
            </div>
            <div className="space-y-2">
              <Label>{td.ttl}</Label>
              <Input name="ttl" type="number" defaultValue={record.ttl} />
            </div>
            <div className="space-y-2">
              <Label>{td.priority}</Label>
              <Input name="priority" type="number" defaultValue={record.priority ?? ''} />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setEditingRecordId(null)}>
              {td.cancel}
            </Button>
            <Button type="submit" size="sm" disabled={updateDnsRecord.isPending}>
              {updateDnsRecord.isPending ? td.saving : td.save}
            </Button>
          </div>
        </form>
      );
    }

    const locks = getDnsRecordLocks(record);
    const managedByWeldReach = isManagedByWeldReach(record);
    const locked = locks.length > 0 || managedByWeldReach;
    // The mail records of a domain connected to WeldReach are read-only like a lock.
    const lockReasons = managedByWeldReach ? [tw.recordManagedHint] : locks.map((l) => l.reason);
    const lockTooltip = lockReasons.join('\n\n');
    // Locks are system-managed only (added when other modules depend on the
    // record). Users can never lock or unlock from the UI — they only see
    // the protection and the reason.
    const primarySystemLock = locks.find((l) => l.source !== 'user');
    let lockBadgeLabel = td.filterLocked;
    if (managedByWeldReach) {
      lockBadgeLabel = tw.recordBadge;
    } else if (primarySystemLock?.source === 'weldmail') {
      lockBadgeLabel = td.usedByEmail;
    } else if (primarySystemLock) {
      lockBadgeLabel = td.usedBy.replace('{source}', getAppName(primarySystemLock.source, primarySystemLock.source));
    }

    return (
      <div
        key={record.id}
        // One line per record where all five columns fit. In a narrower list the
        // type, TTL and actions share the first line, with the name and the value
        // in full on lines of their own.
        className="group flex flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-border/70 px-4 py-3 hover:bg-muted/50 @[760px]/list:flex-nowrap"
      >
        {/* Type */}
        <div className="w-[80px] flex-shrink-0">
          <Badge variant="outline" className="font-mono text-xs min-w-[60px] justify-center">
            {record.type}
          </Badge>
        </div>

        {/* Name */}
        <div className="order-3 min-w-0 basis-full @[760px]/list:order-none @[760px]/list:flex-1 @[760px]/list:basis-0">
          {/* The label goes to the next line rather than over the value. */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span
              className="min-w-0 max-w-full break-all font-mono text-sm font-medium text-foreground @[760px]/list:truncate"
              title={record.name}
            >
              {record.name}
            </span>
            {locked && (
              <span
                className={cn(
                  PILL,
                  'gap-1 flex-shrink-0 text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950',
                )}
                title={managedByWeldReach ? tw.recordManaged : lockTooltip}
              >
                <Lock className="h-3 w-3" />
                {lockBadgeLabel}
              </span>
            )}
          </div>
          {locked && (
            <p className="mt-1 text-xs text-muted-foreground @[760px]/list:truncate">{lockReasons[0]}</p>
          )}
        </div>

        {/* Value */}
        <div className="order-4 min-w-0 basis-full @[760px]/list:order-none @[760px]/list:flex-1 @[760px]/list:basis-0">
          <div className="flex min-w-0 items-start gap-1 @[760px]/list:items-center">
            <span
              className="min-w-0 break-all font-mono text-sm text-muted-foreground @[760px]/list:truncate"
              title={record.value}
            >
              {record.value}
            </span>
            <Button
              variant="ghost"
              size="sm"
              className="h-6 w-6 shrink-0 p-0"
              onClick={() => copyToClipboard(record.value)}
              aria-label={td.copyValue}
              title={td.copyValue}
            >
              <Copy className="h-3.5 w-3.5 text-muted-foreground" />
            </Button>
          </div>
          {record.priority !== null && record.priority !== undefined && (
            <span className="text-xs text-muted-foreground">{td.priority}: {record.priority}</span>
          )}
        </div>

        {/* TTL */}
        <div className="order-1 flex-1 text-sm text-muted-foreground @[760px]/list:order-none @[760px]/list:w-[80px] @[760px]/list:flex-none">{record.ttl}s</div>

        {/* Actions */}
        <div className="order-2 flex shrink-0 items-center justify-end gap-1 @[760px]/list:order-none @[760px]/list:w-[126px]">
          {canManageDns && (
            <>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2"
                onClick={() => { setShowAddRecord(false); setEditingRecordId(record.id); }}
                disabled={locked || updateDnsRecord.isPending || deleteDnsRecord.isPending}
                title={locked ? lockTooltip : undefined}
              >
                {td.edit}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 w-7 p-0"
                onClick={() => void handleDeleteRecord(record)}
                disabled={locked || deleteDnsRecord.isPending}
                title={locked ? lockTooltip : undefined}
              >
                <Trash2 className="h-4 w-4 text-muted-foreground" />
              </Button>
            </>
          )}
        </div>
      </div>
    );
  }, [
    editingRecordId,
    canManageDns,
    updateDnsRecord.isPending,
    deleteDnsRecord.isPending,
    handleUpdateRecord,
    handleDeleteRecord,
    copyToClipboard,
    td,
    tw,
  ]);

  return (
    <div className="flex flex-col h-full">
      {/* Header — mirrors /crm/customers/[id] page-mode header exactly */}
      <div className="flex flex-col bg-background">
        <div className="group/header flex items-center justify-between px-3 md:px-4 py-[12.5px] flex-shrink-0">
          {/* Left Section */}
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {/* Mobile back button */}
            {onClose && (
              <Button
                variant="ghost"
                size="icon"
                className="md:hidden p-1.5 -ml-1 hover:bg-muted rounded-md transition-colors flex-shrink-0"
                onClick={onClose}
                aria-label={td.backToList}
              >
                <X className="h-5 w-5 text-muted-foreground" />
              </Button>
            )}
            <div className="flex items-center gap-2 min-w-0">
              <div className="relative w-7 h-7 rounded-lg flex-shrink-0 overflow-hidden">
                <div className="w-full h-full rounded-lg flex items-center justify-center bg-blue-100 dark:bg-blue-900">
                  <Globe className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                </div>
              </div>
              <h1 className="text-sm md:text-lg font-medium text-foreground truncate">
                {domainName}
              </h1>
              <span className={cn(PILL, status.color, 'shrink-0')}>{t.host.domainsList[status.labelKey]}</span>
              {domain.usedByWeldReach && <UsedByWeldReachBadge />}
            </div>
          </div>

          {/* Right Section */}
          <div className="flex items-center gap-0.5 md:gap-1 flex-shrink-0">
            <Button
              variant="ghost"
              size="icon"
              className="p-1.5 hover:bg-muted rounded-md transition-colors"
              onClick={() => copyToClipboard(domainName)}
              title={td.copyDomain}
            >
              <Copy className="h-4 w-4 text-gray-500" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="p-1.5 hover:bg-muted rounded-md transition-colors"
              onClick={() => window.open(`https://${domainName}`, '_blank')}
              title={td.visitDomain}
            >
              <ExternalLink className="h-4 w-4 text-gray-500" />
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="p-1.5 hover:bg-muted rounded-md transition-colors"
                  title={td.moreActions}
                  aria-label={td.moreActions}
                >
                  <EllipsisVertical className="h-4 w-4 text-gray-500" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => copyToClipboard(domainName)}>
                  <Copy className="h-4 w-4 mr-0.5" />
                  {td.copyDomain}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => window.open(`https://${domainName}`, '_blank')}>
                  <ExternalLink className="h-4 w-4 mr-0.5" />
                  {td.visitDomain}
                </DropdownMenuItem>
                {canRenew && (
                  <DropdownMenuItem onSelect={() => setRenewOpen(true)}>
                    <RefreshCcw className="h-4 w-4 mr-0.5" />
                    {td.renewNow}
                  </DropdownMenuItem>
                )}
                {canRemove && (
                  <DropdownMenuItem
                    className="text-destructive focus:text-destructive"
                    onSelect={() => setRemoveOpen(true)}
                  >
                    <Trash2 className="h-4 w-4 mr-0.5" />
                    {td.removeDomain}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            <RenewDomainDialog domain={renewOpen ? domain : null} onOpenChange={setRenewOpen} />
            <RemoveDomainDialog
              domain={removeOpen ? domain : null}
              onOpenChange={setRemoveOpen}
              onRemoved={onClose}
            />
            {onClose && (
              <Button
                variant="ghost"
                size="icon"
                className="p-1.5 hover:bg-muted rounded-md transition-colors"
                onClick={onClose}
                title={td.close}
                aria-label={td.close}
              >
                <X className="h-4 w-4 text-gray-500" />
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Body — main column with tabs + content + details sidebar */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Left: tabs and content */}
        <div className="flex-1 flex flex-col min-h-0 min-w-0">
          {/* Tabs */}
          <div className="relative z-10">
            <PageTabs
              tabs={tabs}
              activeTab={activeTab}
              onTabChange={(id) => setActiveTab(id as typeof activeTab)}
              innerClassName="px-4 pt-1"
            />
          </div>

          {/* Tab content */}
          <div className="flex-1 overflow-y-auto overflow-x-hidden">
            <div className="p-6 max-w-[960px]">
              {/* DNS Records Tab — uses the same EntityList component as the
                  domains list page and the customer-detail sub-tabs. */}
              {activeTab === 'dns' && (
                <div className="space-y-3">
                  {domain.verificationRecord && (
                    <DomainVerificationCard
                      domainId={domain.id}
                      domainName={domainName}
                      record={domain.verificationRecord}
                    />
                  )}

                  {/* Add DNS Record Form (inline above the list) */}
                  {showAddRecord && (
                    <form
                      onSubmit={(e) => { e.preventDefault(); void handleAddRecord(new FormData(e.currentTarget)); }}
                      className="p-4 rounded-lg border bg-card space-y-4"
                    >
                      <div className="grid gap-4 md:grid-cols-5">
                        <div className="space-y-2">
                          <Label>{td.type}</Label>
                          <Select name="type" defaultValue="A">
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>
                              {DNS_RECORD_TYPES.map((type) => <SelectItem key={type} value={type}>{type}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-2">
                          <Label>{td.name}</Label>
                          <Input name="name" placeholder={domain.fullDomain || '@'} autoCapitalize="none" autoCorrect="off" spellCheck={false} required />
                        </div>
                        <div className="space-y-2">
                          <Label>{td.value}</Label>
                          <Input name="value" placeholder={td.ipOrHostname} autoCapitalize="none" autoCorrect="off" spellCheck={false} required />
                        </div>
                        <div className="space-y-2">
                          <Label>{td.ttl}</Label>
                          <Input name="ttl" type="number" defaultValue="3600" />
                        </div>
                        <div className="space-y-2">
                          <Label>{td.priority}</Label>
                          <Input name="priority" type="number" placeholder="10" />
                        </div>
                      </div>
                      <div className="flex justify-end gap-2">
                        <Button type="button" variant="outline" onClick={() => setShowAddRecord(false)}>
                          {td.cancel}
                        </Button>
                        <Button type="submit" disabled={createDnsRecord.isPending}>
                          {createDnsRecord.isPending ? td.adding : td.addRecord}
                        </Button>
                      </div>
                    </form>
                  )}

                  <div className="@container/list w-full min-w-0">
                    <EntityList<HostDnsRecord>
                      items={dnsRecords}
                      isLoading={false}
                      error={null}
                      headerColumns={dnsHeaderColumns}
                      filters={dnsFilterConfigs}
                      maxFilters={3}
                      applyFilters={dnsApplyFilters}
                      renderRow={renderDnsRow}
                      searchPlaceholder={td.searchDnsRecords}
                      searchFields={['name', 'value', 'type']}
                      emptyStateClassName="pb-24"
                      createButton={
                        canManageDns
                          ? {
                              label: td.addRecord,
                              onClick: () => { setEditingRecordId(null); setShowAddRecord(true); },
                            }
                          : undefined
                      }
                      emptyState={{
                        icon: (
                          <EmptyStateIllustration>
                            <svg width="120" height="120" viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg">
                              <rect x="22" y="32" width="76" height="14" rx="3" className="fill-white dark:fill-white/[0.03] stroke-gray-200 dark:stroke-white/15" strokeWidth="1" />
                              <rect x="22" y="52" width="76" height="14" rx="3" className="fill-white dark:fill-white/[0.03] stroke-gray-200 dark:stroke-white/15" strokeWidth="1" />
                              <rect x="22" y="72" width="76" height="14" rx="3" className="fill-white dark:fill-white/[0.03] stroke-gray-200 dark:stroke-white/15" strokeWidth="1" />
                              <circle cx="32" cy="39" r="2.5" className="fill-gray-300 dark:fill-white/30" />
                              <circle cx="32" cy="59" r="2.5" className="fill-gray-300 dark:fill-white/30" />
                              <circle cx="32" cy="79" r="2.5" className="fill-gray-300 dark:fill-white/30" />
                            </svg>
                          </EmptyStateIllustration>
                        ),
                        title: td.noDnsRecordsTitle,
                        description: canManageDns
                          ? td.noDnsRecordsDescription
                          : td.noDnsRecordsNoZone,
                        action: canManageDns
                          ? { label: td.addRecord, onClick: () => { setEditingRecordId(null); setShowAddRecord(true); } }
                          : undefined,
                      }}
                      noResultsState={{
                        title: td.noMatchingRecordsTitle,
                        description: td.noMatchingRecordsDescription,
                      }}
                    />
                  </div>
                </div>
              )}

              {/* Forwarding Tab */}
              {activeTab === 'forwarding' && (
                <DomainForwards domainId={domain.id} domainName={domainName} hasZone={canManageDns} />
              )}
              {activeTab === 'certificates' && <DomainCertificates domainId={domain.id} />}

              {/* Nameservers Tab */}
              {activeTab === 'nameservers' && (
                <div className="space-y-6">
                  {nameservers.length === 0 ? (
                    <div className="p-4 rounded-lg border border-yellow-200 bg-yellow-50">
                      <div className="flex gap-3">
                        <AlertCircle className="h-4 w-4 text-yellow-600 shrink-0 mt-1" />
                        <div>
                          <p className="font-medium text-yellow-900">{td.noNameserversTitle}</p>
                          <p className="text-sm text-yellow-800 mt-1">
                            {td.noNameserversDescription}
                          </p>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="p-4 rounded-lg border bg-muted/30">
                        <div className="flex gap-3">
                          <Server className="h-4 w-4 text-muted-foreground shrink-0 mt-1" />
                          <div className="space-y-1">
                            <p className="font-medium">{td.nameserversTitle}</p>
                            <p className="text-sm text-muted-foreground">
                              {isExternalDomain
                                ? td.nameserversExternal
                                    .replace('{registrar}', domain.registrar || 'your registrar')
                                    .replace('{domain}', domainName)
                                : td.nameserversAuthoritative}
                            </p>
                            {zoneStatus && (
                              <p className="text-xs text-muted-foreground mt-1">
                                {td.zoneStatus}{' '}
                                <span className="font-medium capitalize">{zoneStatus}</span>
                                {zoneStatus === 'pending' && ` ${td.zonePending}`}
                              </p>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="space-y-3">
                        <p className="text-sm font-medium text-muted-foreground">{td.nameservers}</p>
                        <div className="border rounded-lg divide-y">
                          {nameservers.map((ns, index) => (
                            <div key={ns} className="flex items-center justify-between p-4">
                              <div className="flex items-center gap-4">
                                <span className="text-sm text-muted-foreground w-8">
                                  NS{index + 1}
                                </span>
                                <code className="font-mono text-sm font-medium">{ns}</code>
                              </div>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => copyToClipboard(ns)}
                              >
                                <Copy className="h-4 w-4" />
                              </Button>
                            </div>
                          ))}
                        </div>
                      </div>

                      {isExternalDomain && (
                        <p className="text-sm text-muted-foreground text-center">
                          {td.nameserversPropagated}
                        </p>
                      )}
                    </>
                  )}
                </div>
              )}

              {/* Settings Tab */}
              {activeTab === 'settings' && (
                <div className="space-y-6">
                  <div className="flex items-center justify-between gap-4 p-4 rounded-lg border">
                    <div>
                      <p className="font-medium">{td.autoRenewalTitle}</p>
                      <p className="text-sm text-muted-foreground mt-0.5">
                        {isExternalDomain
                          ? td.autoRenewalNotAvailable
                          : td.autoRenewalDescription}
                      </p>
                    </div>
                    <Switch
                      aria-label={td.autoRenewalTitle}
                      // An external domain renews at its own registrar, never here: off.
                      checked={!isExternalDomain && autoRenew}
                      onCheckedChange={(enabled) => void handleAutoRenewChange(enabled)}
                      disabled={isExternalDomain || toggleAutoRenewMutation.isPending}
                    />
                  </div>

                  {!isExternalDomain && !autoRenew && !toggleAutoRenewMutation.isPending && domain.expiresAt && (
                    <div className="p-4 rounded-lg border border-yellow-200 bg-yellow-50">
                      <div className="flex gap-3">
                        <AlertTriangle className="h-5 w-5 text-yellow-600 shrink-0 mt-0.5" />
                        <div>
                          <p className="font-medium text-yellow-900">{td.autoRenewalDisabledTitle}</p>
                          <p className="text-sm text-yellow-800 mt-1">
                            {td.autoRenewalDisabledDescription.replace('{date}', new Date(domain.expiresAt).toLocaleDateString(getIntlLocale(getLocale())))}
                          </p>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right Sidebar. A fixed 750px left the main column 198px at a 1280px
            window (TASK-1433): narrower, and only from lg up, where the tabs
            and the DNS records still get most of the room. */}
        <div className="hidden lg:flex w-80 xl:w-96 flex-shrink-0 bg-background flex-col">
          <div>
            <PageTabs
              tabs={[{ id: 'details', label: td.details, icon: ListCollapse }]}
              activeTab="details"
              innerClassName="px-4 pt-1"
            />
          </div>
          <div className="flex-1 min-h-0 border-l border-border overflow-y-auto">
            <div className="p-4">
              <DomainSidebarDetails domain={domain} dnsZone={dnsZone} td={td} />
            </div>
          </div>
        </div>
      </div>
      {confirmDialog}
    </div>
  );
}

// ============================================================================
// Sidebar — sections + field rows that match the /crm/customers/[id] sidebar
// design exactly: section header (text-sm font-medium), space-y-3 within a
// section, flex items-center gap-3 for each row, dividers via
// `pt-4 border-t border-border` between sections.
// ============================================================================

function fmtDate(value: string | undefined | null): string {
  if (!value) return '—';
  // The app's language, as the domain list and the rest of WeldSuite use; not the browser's.
  return new Date(value).toLocaleDateString(getIntlLocale(getLocale()), { year: 'numeric', month: 'short', day: 'numeric' });
}

function daysUntil(value: string | undefined | null): number | null {
  if (!value) return null;
  return Math.floor((new Date(value).getTime() - Date.now()) / (1000 * 60 * 60 * 24));
}

type StatusKind = 'ok' | 'warn' | 'err' | 'muted';

const STATUS_PILL_CLASS: Record<StatusKind, string> = {
  ok: 'bg-green-100 text-green-700 dark:bg-emerald-950 dark:text-emerald-300',
  warn: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  err: 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300',
  muted: 'bg-muted text-foreground',
};

function domainStatusKind(status: string): StatusKind {
  if (status === 'active') return 'ok';
  if (status === 'pending') return 'warn';
  if (status === 'expired' || status === 'suspended') return 'err';
  return 'muted';
}

function StatusPill({ kind, children }: Readonly<{ kind: StatusKind; children: React.ReactNode }>) {
  const cls = STATUS_PILL_CLASS[kind];
  return <span className={cn('text-xs px-2 py-0.5 rounded-full', cls)}>{children}</span>;
}

function YesNo({ enabled, td }: { enabled: boolean; td: CommonTranslations }) {
  return enabled
    ? <StatusPill kind="ok">{td.enabled}</StatusPill>
    : <StatusPill kind="muted">{td.disabled}</StatusPill>;
}

type DomainDetailTranslations = ReturnType<typeof useI18n>['t']['host']['domainDetail'];
type CommonTranslations = ReturnType<typeof useI18n>['t']['host']['common'];

function NotApplicable({ td }: Readonly<{ td: DomainDetailTranslations }>) {
  return <StatusPill kind="muted">{td.notApplicable}</StatusPill>;
}

function DomainSidebarDetails({
  domain,
  dnsZone,
  td,
}: Readonly<{
  domain: Domain;
  dnsZone?: DnsZone | null;
  td: DomainDetailTranslations;
}>) {
  const { t } = useI18n();
  const tc = t.host.common;
  const { data: certificates } = useDomainCertificates(domain.id);

  const fullDomain = domain.fullDomain || `${domain.name}.${domain.tld}`;
  const days = daysUntil(domain.expiresAt);
  const statusKind = domainStatusKind(domain.status);
  // Its own registrar renews and locks an external domain, not WeldSuite.
  const isExternal = isExternalDomainRegistrar(domain.registrar);

  const nameservers: string[] =
    (Array.isArray(domain.nameservers) && domain.nameservers.length > 0
      ? domain.nameservers
      : (dnsZone?.externalNameservers as string[] | undefined)) || [];

  let expiryBadge: React.ReactNode = null;
  if (days !== null) {
    if (days < 0) {
      expiryBadge = <StatusPill kind="err">{td.expiredDaysAgo.replace('{days}', String(Math.abs(days)))}</StatusPill>;
    } else if (days < 30) {
      expiryBadge = <StatusPill kind="warn">{td.daysLeft.replace('{days}', String(days))}</StatusPill>;
    } else {
      expiryBadge = <span className="text-sm text-foreground">{td.daysRemaining.replace('{days}', String(days))}</span>;
    }
  }

  const contactRow = (label: string, contact: DomainContact | null | undefined) => {
    if (!contact?.email) return null;
    const name = [contact.firstName, contact.lastName].filter(Boolean).join(' ').trim();
    return (
      <div className="flex items-start gap-3">
        <span className="text-sm text-muted-foreground w-24 flex-shrink-0">{label}</span>
        <div className="text-sm text-foreground min-w-0">
          {name && <div className="truncate">{name}</div>}
          <div className="text-blue-600 hover:underline truncate">
            <a href={`mailto:${contact.email}`}>{contact.email}</a>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Domain Information */}
      <div className="space-y-3">
        <h3 className="text-sm font-medium text-foreground">{td.domainInformation}</h3>
        <div className="flex items-center gap-3">
          <Globe className="h-4 w-4 text-muted-foreground" />
          <span className="text-sm text-foreground font-mono truncate">{fullDomain}</span>
        </div>
        <div className="flex items-center gap-3">
          <Tag className="h-4 w-4 text-muted-foreground" />
          <span className="text-sm text-foreground">.{domain.tld}</span>
        </div>
        <div className="flex items-center gap-3">
          <Building2 className="h-4 w-4 text-muted-foreground" />
          <span className="text-sm text-foreground">{publicDomainRegistrar(domain.registrar)}</span>
        </div>
      </div>

      {/* Status */}
      <div className="space-y-3 pt-4 border-t border-border">
        <h3 className="text-sm font-medium text-foreground">{td.statusSection}</h3>
        <div className="flex items-center gap-3">
          <CircleDot className="h-4 w-4 text-muted-foreground" />
          <StatusPill kind={statusKind}>{domain.status}</StatusPill>
        </div>
        {days !== null && (
          <div className="flex items-center gap-3">
            <Clock className="h-4 w-4 text-muted-foreground" />
            {expiryBadge}
          </div>
        )}
        {dnsZone?.status && (
          <div className="flex items-start gap-3">
            <span className="text-sm text-muted-foreground w-24 flex-shrink-0">{td.zone}</span>
            <span className="text-sm text-foreground capitalize">{dnsZone.status}</span>
          </div>
        )}
        {dnsZone?.provider && (
          <div className="flex items-start gap-3">
            <span className="text-sm text-muted-foreground w-24 flex-shrink-0">{td.provider}</span>
            <span className="text-sm text-foreground capitalize">{dnsZone.provider}</span>
          </div>
        )}
      </div>

      {/* Important Dates */}
      {(domain.registeredAt || domain.expiresAt || domain.renewedAt || domain.createdAt) && (
        <div className="space-y-3 pt-4 border-t border-border">
          <h3 className="text-sm font-medium text-foreground">{td.importantDates}</h3>
          {domain.registeredAt && (
            <div className="flex items-start gap-3">
              <span className="text-sm text-muted-foreground w-24 flex-shrink-0">{td.registered}</span>
              <span className="text-sm text-foreground tabular-nums">{fmtDate(domain.registeredAt)}</span>
            </div>
          )}
          {domain.expiresAt && (
            <div className="flex items-start gap-3">
              <span className="text-sm text-muted-foreground w-24 flex-shrink-0">{td.expires}</span>
              <span className="text-sm text-foreground tabular-nums">{fmtDate(domain.expiresAt)}</span>
            </div>
          )}
          {domain.renewedAt && (
            <div className="flex items-start gap-3">
              <span className="text-sm text-muted-foreground w-24 flex-shrink-0">{td.renewed}</span>
              <span className="text-sm text-foreground tabular-nums">{fmtDate(domain.renewedAt)}</span>
            </div>
          )}
          <div className="flex items-start gap-3">
            <span className="text-sm text-muted-foreground w-24 flex-shrink-0">{td.created}</span>
            <span className="text-sm text-foreground tabular-nums">{fmtDate(domain.createdAt)}</span>
          </div>
          <div className="flex items-start gap-3">
            <span className="text-sm text-muted-foreground w-24 flex-shrink-0">{td.updated}</span>
            <span className="text-sm text-foreground tabular-nums">{fmtDate(domain.updatedAt)}</span>
          </div>
        </div>
      )}

      {/* Settings */}
      <div className="space-y-3 pt-4 border-t border-border">
        <h3 className="text-sm font-medium text-foreground">{td.settingsSection}</h3>
        <div className="flex items-center gap-3">
          <RefreshCcw className="h-4 w-4 text-muted-foreground" />
          <span className="text-sm text-muted-foreground w-32">{td.autoRenew}</span>
          {isExternal ? <NotApplicable td={td} /> : <YesNo enabled={!!domain.autoRenew} td={tc} />}
        </div>
        <div className="flex items-center gap-3">
          <ShieldCheck className="h-4 w-4 text-muted-foreground" />
          <span className="text-sm text-muted-foreground w-32">{td.ssl}</span>
          <YesNo enabled={hasValidCertificate(certificates)} td={tc} />
        </div>
        <div className="flex items-center gap-3">
          <Mail className="h-4 w-4 text-muted-foreground" />
          <span className="text-sm text-muted-foreground w-32">{td.emailForwarding}</span>
          <YesNo enabled={!!domain.emailForwardingEnabled} td={tc} />
        </div>
        <div className="flex items-center gap-3">
          <Shield className="h-4 w-4 text-muted-foreground" />
          <span className="text-sm text-muted-foreground w-32">{td.privacyProtection}</span>
          <YesNo enabled={!!domain.privacyProtection} td={tc} />
        </div>
        <div className="flex items-center gap-3">
          <Lock className="h-4 w-4 text-muted-foreground" />
          <span className="text-sm text-muted-foreground w-32">{td.transferLock}</span>
          {isExternal ? <NotApplicable td={td} /> : <YesNo enabled={!!domain.locked} td={tc} />}
        </div>
      </div>

      {/* Nameservers */}
      {nameservers.length > 0 && (
        <div className="space-y-3 pt-4 border-t border-border">
          <h3 className="text-sm font-medium text-foreground">{td.nameserversSection}</h3>
          {nameservers.map((ns, i) => (
            <div key={ns} className="flex items-center gap-3">
              <span className="text-sm text-muted-foreground w-8 flex-shrink-0">NS{i + 1}</span>
              <code className="text-sm text-foreground font-mono truncate">{ns}</code>
            </div>
          ))}
        </div>
      )}

      {/* Contacts */}
      {((domain.registrantContact as DomainContact | null)?.email ||
        (domain.adminContact as DomainContact | null)?.email ||
        (domain.techContact as DomainContact | null)?.email ||
        (domain.billingContact as DomainContact | null)?.email) && (
        <div className="space-y-3 pt-4 border-t border-border">
          <h3 className="text-sm font-medium text-foreground">{td.contactsSection}</h3>
          {contactRow(td.registrant, domain.registrantContact as DomainContact | null)}
          {contactRow(td.admin, domain.adminContact as DomainContact | null)}
          {contactRow(td.technical, domain.techContact as DomainContact | null)}
          {contactRow(td.billing, domain.billingContact as DomainContact | null)}
        </div>
      )}

      {/* Identifiers */}
      <div className="space-y-3 pt-4 border-t border-border">
        <h3 className="text-sm font-medium text-foreground">{td.identifiers}</h3>
        <div className="flex items-start gap-3">
          <span className="text-sm text-muted-foreground w-24 flex-shrink-0">{td.domainId}</span>
          <code className="text-xs text-muted-foreground font-mono break-all">{domain.id}</code>
        </div>
      </div>

      {/* Notes */}
      {domain.notes && (
        <div className="space-y-3 pt-4 border-t border-border">
          <h3 className="text-sm font-medium text-foreground">{td.notesSection}</h3>
          <p className="text-sm text-foreground whitespace-pre-wrap">{domain.notes}</p>
        </div>
      )}
    </div>
  );
}
