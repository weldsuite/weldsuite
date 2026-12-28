import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { useMemo, useState } from 'react';
import { formatMediumDateNow } from '@/lib/i18n/date-locale';
import { Loader2, Mail, Plus, Unplug } from 'lucide-react';
import { toast } from 'sonner';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@weldsuite/ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { ListTable, type ListTableAction, type ListTableColumn } from '@weldsuite/ui/components/list-table';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { useTranslations } from '@weldsuite/i18n/client';
import { useI18n } from '@/lib/i18n/provider';
import { useAppApiClient } from '@/lib/api/use-app-api';
import { FilterPills, type ActiveFilter, type FilterConfig } from '@/components/entity-list';
import { ExpandingSearchInput } from '@/components/settings/expanding-search-input';
import { DeskEmailSkeleton } from '@/app/settings/apps/welddesk/skeletons';

interface HelpdeskEmailAddress {
  id: string;
  email: string;
  accountId: string;
  isActive: boolean;
  createdAt: string;
}

interface VerifiedDomain {
  id: string;
  domainName: string;
  dnsStatus: string;
  isActive: boolean;
}

interface MailAccount {
  id: string;
  name: string;
  email: string;
  displayName: string | null;
  provider: string;
  status: string;
  isLinkedToHelpdesk: boolean;
}

const domainOf = (email: string) => email.slice(email.lastIndexOf('@') + 1).toLowerCase();

/**
 * Settings → Apps → WeldDesk → Email: the addresses whose mail becomes
 * helpdesk conversations. Laid out like every app settings page (WeldMail's
 * accounts tab): title and description, a toolbar with Filter, search and
 * "Connect address", and a table of the connected addresses, kept (with one
 * line inside) when there are none. Connecting
 * (an existing mail account, or a new address on a verified domain) is a
 * dialog.
 */
export function EmailSettingsClient() {
  const { t } = useI18n();
  const st = useTranslations();
  const { getClient } = useAppApiClient();
  const queryClient = useQueryClient();
  const ei = t.helpdesk.integrationSettings;

  const [connectOpen, setConnectOpen] = useState(false);
  const [localPart, setLocalPart] = useState('');
  const [selectedDomain, setSelectedDomain] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilters, setActiveFilters] = useState<ActiveFilter[]>([]);

  const { data: addresses, isLoading: addressesLoading, isError, refetch } = useQuery({
    queryKey: ['helpdesk', 'email', 'addresses'],
    queryFn: async () => {
      const client = await getClient();
      const res = await client.get<{ data: HelpdeskEmailAddress[] }>('/helpdesk-email/addresses');
      return res.data || [];
    },
    staleTime: 5 * 60 * 1000,
  });

  const { data: domains, isLoading: domainsLoading } = useQuery({
    queryKey: ['helpdesk', 'email', 'domains'],
    queryFn: async () => {
      const client = await getClient();
      const res = await client.get<{ data: VerifiedDomain[] }>('/helpdesk-email/domains');
      return res.data || [];
    },
    staleTime: 5 * 60 * 1000,
  });

  const { data: mailAccounts, isLoading: mailAccountsLoading } = useQuery({
    queryKey: ['helpdesk', 'email', 'mail-accounts'],
    queryFn: async () => {
      const client = await getClient();
      const res = await client.get<{ data: MailAccount[] }>('/helpdesk-email/mail-accounts');
      return res.data || [];
    },
    staleTime: 5 * 60 * 1000,
  });

  const connectMutation = useMutation({
    mutationFn: async (email: string) => {
      const client = await getClient();
      return client.post<{ data: HelpdeskEmailAddress }>('/helpdesk-email/addresses', { email });
    },
    onSuccess: () => {
      toast.success(ei.emailConnected);
      setLocalPart('');
      setSelectedDomain('');
      setConnectOpen(false);
      queryClient.invalidateQueries({ queryKey: ['helpdesk', 'email'] });
    },
    onError: (err: Error) => {
      toast.error(err.message);
    },
  });

  const disconnectMutation = useMutation({
    mutationFn: async (id: string) => {
      const client = await getClient();
      return client.delete<{ data: { id: string; isActive: boolean } }>(`/helpdesk-email/addresses/${id}`);
    },
    onSuccess: () => {
      toast.success(ei.emailDisconnected);
      queryClient.invalidateQueries({ queryKey: ['helpdesk', 'email'] });
    },
    onError: () => {
      toast.error(ei.failedToDisconnectEmail);
    },
  });

  const handleConnectNew = () => {
    if (!localPart || !selectedDomain) {
      toast.error(ei.pleaseEnterEmailAndDomain);
      return;
    }
    connectMutation.mutate(`${localPart}@${selectedDomain}`);
  };

  const activeAddresses = useMemo(() => (addresses || []).filter((a) => a.isActive), [addresses]);
  const availableMailAccounts = (mailAccounts || []).filter((a) => !a.isLinkedToHelpdesk);
  const verifiedDomains = domains || [];
  const accountName = useMemo(() => {
    const byId = new Map((mailAccounts || []).map((a) => [a.id, a.displayName || a.name]));
    return (accountId: string) => byId.get(accountId) || '—';
  }, [mailAccounts]);

  const filterConfigs: FilterConfig[] = useMemo(() => {
    const addressDomains = [...new Set(activeAddresses.map((a) => domainOf(a.email)))].sort((a, b) => a.localeCompare(b));
    return [
      {
        field: 'domain',
        label: ei.emailFilterDomain,
        filterType: 'select',
        options: addressDomains.map((domain) => ({ value: domain, label: domain })),
      },
    ];
  }, [activeAddresses, ei.emailFilterDomain]);

  if (addressesLoading) return <DeskEmailSkeleton />;
  if (isError && !addresses) return <ErrorState onRetry={() => void refetch()} />;

  const query = searchQuery.trim().toLowerCase();
  const shown = activeAddresses.filter(
    (address) =>
      (!query || address.email.toLowerCase().includes(query) || accountName(address.accountId).toLowerCase().includes(query)) &&
      activeFilters.every((filter) => {
        if (!filter.value || filter.field !== 'domain') return true;
        const matches = domainOf(address.email) === filter.value;
        return filter.operator === 'is' ? matches : !matches;
      }),
  );

  const columns: ListTableColumn<HelpdeskEmailAddress>[] = [
    {
      id: 'address',
      header: ei.emailColAddress,
      width: 'min-w-[200px] flex-1',
      cell: (address) => <span className="block truncate text-sm font-medium">{address.email}</span>,
    },
    {
      id: 'account',
      header: ei.emailColAccount,
      width: 'w-[180px]',
      cell: (address) => <span className="block truncate text-sm text-muted-foreground">{accountName(address.accountId)}</span>,
    },
    {
      id: 'connected',
      header: ei.emailColConnected,
      width: 'w-[120px]',
      cell: (address) => (
        <span className="whitespace-nowrap text-sm tabular-nums text-muted-foreground">
          {formatMediumDateNow(address.createdAt)}
        </span>
      ),
    },
  ];

  const actions: ListTableAction<HelpdeskEmailAddress>[] = [
    {
      id: 'disconnect',
      label: ei.emailDisconnect,
      icon: Unplug,
      variant: 'destructive',
      disabled: () => disconnectMutation.isPending,
      onClick: (address) => disconnectMutation.mutate(address.id),
    },
  ];

  const narrowed = query !== '' || activeFilters.some((filter) => filter.value);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.settings.welddesk.emailTitle}</h1>
        <p className="text-muted-foreground">{ei.emailSettingsDesc}</p>
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <FilterPills
              filters={activeFilters}
              filterConfigs={filterConfigs}
              maxFilters={5}
              onFiltersChange={setActiveFilters}
            />
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <ExpandingSearchInput value={searchQuery} onChange={setSearchQuery} placeholder={ei.emailSearchPlaceholder} />
            <Button size="sm" onClick={() => setConnectOpen(true)} data-testid="desk-email-connect">
              <Plus className="h-4 w-4" />
              {ei.emailConnectAddress}
            </Button>
          </div>
        </div>

        <ListTable
          columns={columns}
          data={shown}
          // Framed like the other settings lists, and kept as a table (frame and
          // column headers) with one line inside when there is nothing to list.
          className="overflow-clip rounded-lg border [&>*:last-child]:border-b-0"
          rowKey={(address) => address.id}
          actions={actions}
          emptyMessage={<span className="text-sm">{narrowed ? ei.emailNoResults : ei.emailNoAddresses}</span>}
          headerWhenEmpty
        />
      </div>

      <Dialog open={connectOpen} onOpenChange={setConnectOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{ei.emailAddAddress}</DialogTitle>
            <DialogDescription>{ei.emailAddAddressDesc}</DialogDescription>
          </DialogHeader>

          {(mailAccountsLoading || domainsLoading) && (
            <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              {t.helpdesk.inbox.loading}
            </div>
          )}

          {!mailAccountsLoading && availableMailAccounts.length > 0 && (
            <div className="space-y-2">
              <Label>{ei.emailExistingAccount}</Label>
              <div className="overflow-hidden rounded-md border divide-y">
                {availableMailAccounts.map((account) => (
                  <div key={account.id} className="flex items-center justify-between gap-3 px-3 py-2">
                    <div className="flex min-w-0 items-center gap-3">
                      <Mail className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{account.email}</p>
                        <p className="truncate text-xs text-muted-foreground">{account.displayName || account.name}</p>
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => connectMutation.mutate(account.email)}
                      disabled={connectMutation.isPending}
                    >
                      {ei.emailConnectButton}
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {!domainsLoading && verifiedDomains.length > 0 && (
            <div className="space-y-2">
              <Label htmlFor="desk-email-local-part">{ei.emailNewAddress}</Label>
              <div className="flex items-center gap-2">
                <Input
                  id="desk-email-local-part"
                  value={localPart}
                  onChange={(e) => setLocalPart(e.target.value.toLowerCase().replace(/[^a-z0-9._+-]/g, ''))}
                  placeholder={st('sweep.welddesk.emailSettings.localPartPlaceholder')}
                  className="flex-1"
                />
                <span className="text-sm text-muted-foreground">@</span>
                <Select value={selectedDomain} onValueChange={setSelectedDomain}>
                  <SelectTrigger className="w-[200px]">
                    <SelectValue placeholder={ei.emailSelectDomain} />
                  </SelectTrigger>
                  <SelectContent>
                    {verifiedDomains.map((d) => (
                      <SelectItem key={d.id} value={d.domainName}>
                        {d.domainName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {localPart && selectedDomain && (
                <p className="text-sm text-muted-foreground">
                  {ei.emailWillConnect} <span className="font-medium text-foreground">{localPart}@{selectedDomain}</span>
                </p>
              )}
              <Button onClick={handleConnectNew} disabled={!localPart || !selectedDomain || connectMutation.isPending}>
                {connectMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                {connectMutation.isPending ? ei.emailConnectingButton : ei.emailConnectAddress}
              </Button>
            </div>
          )}

          {!mailAccountsLoading &&
            !domainsLoading &&
            verifiedDomains.length === 0 &&
            availableMailAccounts.length === 0 && (
              <p className="text-sm text-muted-foreground">
                {ei.emailNoVerifiedDomains} {ei.emailGoToSettingsLink}
              </p>
            )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
