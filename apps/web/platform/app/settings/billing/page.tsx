
import { useEffect, useState, useMemo } from 'react';
import {
  ColumnDef,
  flexRender,
  getCoreRowModel,
  useReactTable,
} from '@tanstack/react-table';
import { useConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { Button } from '@weldsuite/ui/components/button';
import { Badge } from '@weldsuite/ui/components/badge';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { Progress } from '@weldsuite/ui/components/progress';
import { Download, Plus, Star } from 'lucide-react';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@weldsuite/ui/components/table';
import { AccessDeniedEmptyState } from '@/components/access-denied-empty-state';
import { topUpPriceCents } from '@weldsuite/app-api-client/schemas/credits';
import { usePermissions } from '@weldsuite/permissions/react';
import { useAppApiClient } from '@/lib/api/use-app-api';
import type { BillingSubscriptionResponse, BillingInvoiceResponse, PhoneSubscriptionResponse } from '@/lib/api/domains/billing';
import type { VoipPhoneNumber } from '@/lib/api/domains/call-intelligence';
import type { HostDomain } from '@/lib/api/domains/weldhost';
import { useSubscription, useInvoices, usePlanLimits, usePhoneSubscription, useCancelSubscription, useReactivateSubscription, useCreditsBalance, useBuyCredits } from '@/hooks/queries/use-billing-queries';
import { useWorkspaceSettings } from '@/hooks/queries/use-settings-queries';
import { Billing } from '@/lib/api/types/apps/billing.types';
import { usePersonalWorkspace } from '@/hooks/use-personal-workspace';
import { normalizeNumberType } from '@/lib/telephony/number-status';
import { formatDate } from '@/lib/utils';
import { toast } from 'sonner';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@weldsuite/ui/components/tooltip';
import { useRouter, useSearchParams } from '@/lib/router';
import { useI18n } from '@/lib/i18n/provider';
import { useTranslations } from '@weldsuite/i18n/client';
import { PaymentMethodsSection } from './payment-methods-section';
import { BillingDetailsDialog } from './billing-details-dialog';
import {
  billingDetailsFromSettings,
  formatBillingAddress,
  formatBillingAmount,
  hasPaidSubscription,
  type WorkspaceBillingSettings,
} from './billing-details';
import { domainExpiry, domainStatusLabel, invoiceStatusLabel } from './status-labels';
import { ManagedBillingView } from '@/components/partner/managed-billing-view';
import { useManagedBilling } from '@/hooks/queries/use-partner-queries';
import { billingProvider, isFeatureAvailable } from '@/lib/edition';
import { useBillingDetailsGate } from '@/hooks/use-billing-details-gate';
import { BuyCreditsDialog } from './buy-credits-dialog';
import { AutoTopUpSettings } from './auto-top-up-settings';
import { useCreditCheckoutReturn, type BillingCheckoutReturnStrings } from './credit-checkout-return';
import { MollieBillingNotices } from '@/components/billing/mollie-billing-notices';
import { StopYearlyPlanDialog, WithdrawFromContract } from '@/components/billing/consumer-contract';
import { PlanExtras } from '@/components/billing/plan-extras';
import { ManageSeatsAction } from '@/components/billing/manage-seats';
import { formatPlanPrice, hasRunningPlan } from '@/components/settings/plan-pricing';
import { isFreeSlug } from '@/components/settings/plan-features';
import { useInvoiceLinkClick } from '@/hooks/use-invoice-document';
import { CreditsWalletSettings } from './credits-wallet-settings';
import { UsageMetersSection } from './usage-meters-section';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { getLocale } from '@weldsuite/i18n';
import { SettingsBillingSkeleton } from '@/app/settings/skeletons';

type BillingStrings = ReturnType<typeof useI18n>['t']['settings']['billing'];
type Translate = ReturnType<typeof useTranslations>;

/** `normalizeNumberType`'s value → its label under `settings.phoneNumbers.newNumber.search.types`. */
const NUMBER_TYPE_KEYS: Record<string, string> = {
  local: 'local',
  national: 'national',
  mobile: 'mobile',
  'toll-free': 'tollFree',
};

function buildPhoneColumns(
  ts: BillingStrings,
  st: Translate,
  monthly: string,
  language: string,
): ColumnDef<VoipPhoneNumber>[] {
  return [
    {
      accessorKey: 'phoneNumber',
      header: ts.number,
      size: 250,
      cell: ({ row }) => {
        const phone = row.original;
        return (
          <div className="flex items-center gap-2">
            <span className="font-mono font-medium">
              {phone.formattedNumber || phone.phoneNumber}
            </span>
            {phone.isDefault && (
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Star className="h-3.5 w-3.5 text-yellow-500 fill-yellow-500 flex-shrink-0" />
                  </TooltipTrigger>
                  <TooltipContent>
                    <p>{st('sweep.settings.billingPage.defaultPhoneNumber')}</p>
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            )}
          </div>
        );
      },
    },
    {
      id: 'type',
      header: ts.type,
      cell: ({ row }) => (
        <Badge variant="secondary" className="text-xs rounded-md border border-border">
          {st(`settings.phoneNumbers.newNumber.search.types.${NUMBER_TYPE_KEYS[normalizeNumberType(row.original.numberType)] ?? 'local'}`)}
        </Badge>
      ),
    },
    {
      accessorKey: 'countryCode',
      header: ts.country,
      cell: ({ row }) => (
        <Badge variant="secondary" className="font-mono text-xs rounded-md border border-border">
          {row.original.countryCode}
        </Badge>
      ),
    },
    {
      id: 'monthly',
      header: monthly,
      cell: ({ row }) => (
        <span className="text-sm">
          {row.original.monthlyPriceTokens == null
            ? '—'
            : formatBillingAmount(row.original.monthlyPriceTokens, 'EUR', language)}
        </span>
      ),
    },
  ];
}

function PhoneNumbersTable({
  phoneNumbers,
  phoneSubscription,
  formatCurrency,
}: Readonly<{
  phoneNumbers: VoipPhoneNumber[];
  phoneSubscription: PhoneSubscriptionResponse | null;
  formatCurrency: (amount: number, currency?: string) => string;
}>) {
  const { t, language } = useI18n();
  const st = useTranslations();
  const ts = t.settings.billing;
  const monthly = t.settings.phoneNumbers.status.priceColumn;
  const columns = useMemo(
    () => buildPhoneColumns(ts, st, monthly, language),
    [ts, st, monthly, language],
  );

  const table = useReactTable({
    data: phoneNumbers,
    columns,
    getCoreRowModel: getCoreRowModel(),
  });

  return (
    <div className="overflow-hidden rounded-md border">
      <Table>
        <TableHeader>
          {table.getHeaderGroups().map((headerGroup) => (
            <TableRow key={headerGroup.id}>
              {headerGroup.headers.map((header) => (
                <TableHead key={header.id} className="text-[13.5px]" style={{ width: header.getSize() }}>
                  {header.isPlaceholder
                    ? null
                    : flexRender(
                        header.column.columnDef.header,
                        header.getContext()
                      )}
                </TableHead>
              ))}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {table.getRowModel().rows?.length ? (
            <>
              {table.getRowModel().rows.map((row) => (
                <TableRow key={row.id}>
                  {row.getVisibleCells().map((cell) => (
                    <TableCell key={cell.id} className="h-[42px] py-0 px-3" style={{ width: cell.column.getSize() }}>
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
              {phoneSubscription?.exists && phoneSubscription.totalMonthly != null && (
                <TableRow>
                  <TableCell className="h-[42px] py-0 px-3 bg-muted/30 font-medium text-sm" colSpan={3}>
                    {ts.monthlyTotal}
                  </TableCell>
                  <TableCell className="h-[42px] py-0 px-3 bg-muted/30 font-medium text-sm">
                    {formatCurrency(phoneSubscription.totalMonthly)}{ts.perMonth}
                  </TableCell>
                </TableRow>
              )}
            </>
          ) : (
            <TableRow>
              <TableCell colSpan={columns.length} className="h-24 text-center text-muted-foreground">
                {ts.noPhoneNumbers}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </div>
  );
}

const DOMAIN_STATUS_CLASSES: Record<string, string> = {
  active: 'bg-green-50 text-green-700 border-green-200 dark:bg-green-950/30 dark:text-green-400 dark:border-green-800',
  expired: 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/30 dark:text-red-400 dark:border-red-800',
};

function domainStatusClass(status: string | null | undefined): string {
  return (status && DOMAIN_STATUS_CLASSES[status]) || '';
}

function buildDomainColumns(ts: BillingStrings, statusLabel: string): ColumnDef<HostDomain>[] {
  return [
    {
      accessorKey: 'fullDomain',
      header: ts.domain,
      size: 250,
      cell: ({ row }) => (
        <span className="font-medium">{row.original.fullDomain}</span>
      ),
    },
    {
      id: 'expires',
      header: ts.expires,
      cell: ({ row }) => {
        const domain = row.original;
        return (
          <span className={`text-sm tabular-nums${domain.expiresAt ? '' : ' text-muted-foreground'}`}>
            {domain.expiresAt
              ? formatDate(domain.expiresAt)
              : '—'}
          </span>
        );
      },
    },
    {
      id: 'autoRenew',
      header: ts.autoRenew,
      cell: ({ row }) => (
        <span className="text-sm text-muted-foreground">
          {row.original.autoRenew ? ts.yes : ts.no}
        </span>
      ),
    },
    {
      id: 'status',
      header: statusLabel,
      cell: ({ row }) => {
        const domain = row.original;
        const expiry = domainExpiry(domain.expiresAt);
        // The registrar updates the status later than the date: a domain that ran out reads as expired at once.
        const status = expiry === 'expired' && domain.status === 'active' ? 'expired' : domain.status;
        return (
          <div className="flex items-center gap-1.5">
            {expiry === 'soon' && status !== 'expired' && (
              <Badge variant="outline" className="rounded-sm text-xs bg-yellow-50 text-yellow-700 border-yellow-200 dark:bg-yellow-950/30 dark:text-yellow-400 dark:border-yellow-800">
                {ts.expiringDoon}
              </Badge>
            )}
            <Badge
              variant="outline"
              className={`rounded-sm text-xs ${domainStatusClass(status)}`}
            >
              {domainStatusLabel(status, ts.domainStatuses)}
            </Badge>
          </div>
        );
      },
    },
  ];
}

function DomainsTable({ domains }: Readonly<{ domains: HostDomain[] }>) {
  const { t } = useI18n();
  const ts = t.settings.billing;
  const columns = useMemo(() => buildDomainColumns(ts, t.common.labels.status), [ts, t.common.labels.status]);

  const table = useReactTable({
    data: domains,
    columns,
    getCoreRowModel: getCoreRowModel(),
  });

  return (
    <div className="overflow-hidden rounded-md border">
      <Table>
        <TableHeader>
          {table.getHeaderGroups().map((headerGroup) => (
            <TableRow key={headerGroup.id}>
              {headerGroup.headers.map((header) => (
                <TableHead key={header.id} className="text-[13.5px]" style={{ width: header.getSize() }}>
                  {header.isPlaceholder
                    ? null
                    : flexRender(
                        header.column.columnDef.header,
                        header.getContext()
                      )}
                </TableHead>
              ))}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {table.getRowModel().rows?.length ? (
            table.getRowModel().rows.map((row) => (
              <TableRow key={row.id}>
                {row.getVisibleCells().map((cell) => (
                  <TableCell key={cell.id} className="h-[42px] py-0 px-3" style={{ width: cell.column.getSize() }}>
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </TableCell>
                ))}
              </TableRow>
            ))
          ) : (
            <TableRow>
              <TableCell colSpan={columns.length} className="h-24 text-center text-muted-foreground">
                {ts.noDomains}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </div>
  );
}

// Seat and credit usage figures derived from the subscription and plan limits.
function computeBillingUsage(
  subscription: BillingSubscriptionResponse | null,
  planLimits: Billing.PlanLimits | null,
) {
  const membersUsed = subscription?.usedSeats || planLimits?.currentUsage?.memberCount || 1;
  // On a flat price one seat is billed, and the plan's maximum says how many people fit.
  const membersTotal = subscription?.flatPrice
    ? planLimits?.maxMembers
    : subscription?.purchasedSeats || planLimits?.maxMembers || planLimits?.purchasedSeats;
  const membersPercentage = membersTotal ? (membersUsed / membersTotal) * 100 : 0;

  const creditsUsed = planLimits?.currentUsage?.aiCreditsUsedThisMonth || 0;
  const creditsTotal = planLimits?.currentUsage?.creditsMonthlyAllocation || planLimits?.aiCreditsPerMonth || 250;
  const creditsBalance = planLimits?.currentUsage?.creditsBalance ?? (creditsTotal - creditsUsed);

  return { membersUsed, membersTotal, membersPercentage, creditsBalance };
}

/** A date for prose ("19 December 2026"), in the UI language. */
function formatLongDate(value: string, language: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  try {
    return new Intl.DateTimeFormat(language, { dateStyle: 'long' }).format(date);
  } catch {
    return new Intl.DateTimeFormat(undefined, { dateStyle: 'long' }).format(date);
  }
}

const SUBSCRIPTION_STATUS_KEYS: Record<string, keyof BillingStrings['statuses']> = {
  active: 'active',
  trialing: 'trialing',
  past_due: 'pastDue',
  unpaid: 'unpaid',
  incomplete: 'incomplete',
  paused: 'paused',
  canceled: 'canceled',
  cancelled: 'canceled',
};

/** A subscription status as the user reads it; an unknown status is shown as it is. */
function subscriptionStatusLabel(status: string, ts: BillingStrings): string {
  const key = SUBSCRIPTION_STATUS_KEYS[status];
  return key ? ts.statuses[key] : status;
}

function subscriptionCycleLabel(cycle: string, ts: BillingStrings): string {
  if (cycle === 'monthly') return ts.cycles.monthly;
  if (cycle === 'yearly') return ts.cycles.yearly;
  return cycle;
}

// Subtitle under "Current plan": renewal / cancellation date, or the status.
// `renewalDate` is null when the subscription has no period end (the Free plan).
function describePlanStatus(
  subscription: BillingSubscriptionResponse | null,
  renewalDate: string | null,
  ts: BillingStrings,
  language: string,
): string {
  // The free trial: the payment method is charged when it ends (unless the plan is cancelled, which ends it instead).
  if (subscription?.status === 'trialing' && subscription.trialEndsAt && !subscription.cancelAtPeriodEnd) {
    return ts.trialEndsCharge.replace('{date}', formatLongDate(subscription.trialEndsAt, language));
  }
  if (subscription?.status === 'active' && !subscription?.cancelAtPeriodEnd) {
    if (renewalDate) return ts.renews.replace('{date}', renewalDate);
    return isFreeSlug(subscription.planSlug) ? ts.freePlanNoRenewal : '';
  }
  if (subscription?.cancelAtPeriodEnd) {
    return renewalDate ? ts.cancels.replace('{date}', renewalDate) : ts.canceling;
  }
  return subscription?.status ? subscriptionStatusLabel(subscription.status, ts) : ts.accessDeniedPlans;
}

/**
 * The ways to end the plan: cancel it for the period end (or keep it after all),
 * and what only private people have, stopping a yearly plan today and their
 * right of withdrawal.
 */
function EndPlan({ subscription }: Readonly<{ subscription: BillingSubscriptionResponse }>) {
  const { t, format } = useI18n();
  const ts = t.settings.billing;
  const cancelMutation = useCancelSubscription();
  const reactivateMutation = useReactivateSubscription();
  // A private person's yearly plan past its first year can also stop today, with money back.
  const endNow = subscription.consumer?.endNow ?? null;
  const withdraw = subscription.consumer?.withdraw ?? null;
  const [stopDialogOpen, setStopDialogOpen] = useState(false);
  const { confirm, confirmDialog } = useConfirmDialog();
  // Private people pay through Mollie, which has no Stripe subscription to go by.
  const canCancel = subscription.consumer ? hasRunningPlan(subscription) : hasPaidSubscription(subscription);

  const cancelSubscription = async () => {
    try {
      const result = await cancelMutation.mutateAsync();
      if (result.success) {
        toast.success(ts.messages.cancelSuccess);
      } else {
        toast.error(ts.messages.cancelFailed);
      }
    } catch {
      toast.error(ts.messages.cancelFailed);
    }
  };

  const handleCancelSubscription = async () => {
    if (endNow) {
      setStopDialogOpen(true);
      return;
    }
    const confirmed = await confirm({
      title: ts.cancelSubscription,
      description: ts.cancelConfirm,
      confirmLabel: ts.cancelSubscription,
      cancelLabel: t.common.actions.back,
      variant: 'destructive',
    });
    if (!confirmed) return;
    await cancelSubscription();
  };

  const handleReactivateSubscription = async () => {
    try {
      const result = await reactivateMutation.mutateAsync();
      if (result.success) {
        toast.success(ts.messages.reactivateSuccess);
      } else {
        toast.error(ts.messages.reactivateFailed);
      }
    } catch {
      toast.error(ts.messages.reactivateFailed);
    }
  };

  return (
    <>
      {canCancel && (
        <div className="flex flex-wrap gap-2">
          {subscription.cancelAtPeriodEnd ? (
            <>
              <Button variant="outline" onClick={handleReactivateSubscription}>
                {ts.reactivateSubscription}
              </Button>
              {endNow && (
                <Button variant="outline" onClick={() => setStopDialogOpen(true)}>
                  {format(ts.consumer.stopNowButton, { amount: formatPlanPrice(endNow.refund, endNow.currency) })}
                </Button>
              )}
            </>
          ) : (
            <Button variant="outline" onClick={handleCancelSubscription}>
              {ts.cancelSubscription}
            </Button>
          )}
        </div>
      )}

      {endNow && (
        <StopYearlyPlanDialog
          open={stopDialogOpen}
          onOpenChange={setStopDialogOpen}
          planName={subscription.planName}
          periodEnd={subscription.currentPeriodEnd}
          endNow={endNow}
          onStopLater={subscription.cancelAtPeriodEnd ? undefined : cancelSubscription}
        />
      )}
      {confirmDialog}

      {/* The right of withdrawal, while it runs: its own button, apart from cancelling. */}
      {withdraw && <WithdrawFromContract planName={subscription.planName} withdraw={withdraw} />}
    </>
  );
}

/** The phone numbers paid for. Private plans have none, so there it only shows for numbers that exist. */
function PhoneNumbersSection({
  canManage,
  ...table
}: Readonly<React.ComponentProps<typeof PhoneNumbersTable> & { canManage: boolean }>) {
  const { t } = useI18n();
  const ts = t.settings.billing;
  const router = useRouter();
  const { isPersonal } = usePersonalWorkspace();
  const { phoneNumbers } = table;

  if (isPersonal && phoneNumbers.length === 0) return null;

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2">
          <h2 className="text-base font-semibold">{ts.phoneNumbersSection}</h2>
          <span className="text-[11px] font-mono text-gray-600 dark:text-muted-foreground bg-gray-100 dark:bg-secondary border border-gray-200 dark:border-border w-[18px] h-[18px] flex items-center justify-center rounded-[5px]">{phoneNumbers.length}</span>
        </div>
        {canManage && (
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => router.push('/settings/apps/phone-numbers')}>
              {t.settings.actions.manage}
            </Button>
            <Button variant="outline" size="sm" onClick={() => router.push('/settings/apps/phone-numbers/new-number')}>
              <Plus className="w-3.5 h-3.5 mr-0.5" />
              {ts.addNumber}
            </Button>
          </div>
        )}
      </div>

      <PhoneNumbersTable {...table} />
    </div>
  );
}

function formatRenewalDate(
  subscription: BillingSubscriptionResponse | null,
  language: Parameters<typeof formatLongDate>[1],
): string | null {
  return subscription?.currentPeriodEnd ? formatLongDate(subscription.currentPeriodEnd, language) : null;
}

/** A query that failed and has nothing earlier to show. */
function failedWithoutData(query: Readonly<{ isError: boolean; data: unknown }>): boolean {
  return query.isError && query.data === undefined;
}

function DirectBillingSettings() {
  const { t, language } = useI18n();
  const st = useTranslations();
  const ts = t.settings.billing;
  const router = useRouter();
  const searchParams = useSearchParams();
  const { can } = usePermissions();
  const canReadBilling = can('billing:read');
  const canManageBilling = can('billing:manage');

  // React Query hooks
  const subscriptionQuery = useSubscription();
  const invoicesQuery = useInvoices(10);
  const limitsQuery = usePlanLimits();
  const planQueries = [subscriptionQuery, invoicesQuery, limitsQuery];
  const { data: subData } = subscriptionQuery;
  const { data: invoicesData } = invoicesQuery;
  const { data: limitsData } = limitsQuery;
  const { data: phoneSubData } = usePhoneSubscription();
  const { data: settingsData } = useWorkspaceSettings();
  const { data: creditsBalanceData } = useCreditsBalance();
  const buyCreditsMutation = useBuyCredits();
  const onInvoiceLinkClick = useInvoiceLinkClick();

  const creditsWallet = (creditsBalanceData?.data as { currentBalance?: number; isLow?: boolean } | undefined) ?? null;
  const [buyCreditsOpen, setBuyCreditsOpen] = useState(false);

  // useSubscription() hands back the subscription itself, not an envelope.
  const subscription = (subData as BillingSubscriptionResponse) ?? null;
  const invoices = (invoicesData?.data as BillingInvoiceResponse[]) ?? [];
  const planLimits = (limitsData?.data as Billing.PlanLimits) ?? null;
  const phoneSubscription = (phoneSubData?.data as PhoneSubscriptionResponse) ?? null;

  const loading = canReadBilling && planQueries.some((query) => query.isLoading);
  const { getClient } = useAppApiClient();

  // Phone numbers and domains
  const [phoneNumbers, setPhoneNumbers] = useState<VoipPhoneNumber[]>([]);
  const [domains, setDomains] = useState<HostDomain[]>([]);
  const [billingDialogOpen, setBillingDialogOpen] = useState(false);
  // The card shows only what is saved; the dialog edits its own form copy.
  const billingDetails = useMemo(
    () => billingDetailsFromSettings(settingsData?.data as WorkspaceBillingSettings | null | undefined),
    [settingsData],
  );

  // Load phone numbers and domains
  useEffect(() => {
    if (!canReadBilling) return;
    getClient().then(async (client) => {
      try {
        const [phoneResult, domainResult] = await Promise.all([
          client.get<{ data?: VoipPhoneNumber[] }>('/billing/phone-numbers'),
          client.get<{ data?: HostDomain[] }>('/billing/domains'),
        ]);
        if (phoneResult.data) setPhoneNumbers(phoneResult.data);
        if (domainResult.data) setDomains(domainResult.data);
      } catch {
        // Best-effort load — phone numbers/domains are supplementary billing info.
      }
    });
  }, [canReadBilling, getClient]);

  // Surface the outcome of a returning credit-topup checkout, then strip its
  // query params so a refresh doesn't re-toast.
  // A Mollie plan checkout (`?checkout=bpy_…`) is looked up too and the billing queries refreshed.
  const mollieStrings = ts.mollie;
  const billingReturnStrings = useMemo<BillingCheckoutReturnStrings>(
    () => ({
      planPaid: mollieStrings.checkoutPlanPaid,
      changePaid: mollieStrings.checkoutChangePaid,
      mandatePaid: mollieStrings.checkoutMandatePaid,
      payLinkPaid: mollieStrings.checkoutPayLinkPaid,
      trialPaid: mollieStrings.checkoutTrialStarted,
      pending: mollieStrings.checkoutPending,
      cancelled: mollieStrings.checkoutCancelled,
      notCompleted: mollieStrings.checkoutNotCompleted,
      payLinkDone: mollieStrings.payLinkDone,
      payLinkExpired: mollieStrings.payLinkExpired,
    }),
    [mollieStrings],
  );
  useCreditCheckoutReturn(ts.creditsWallet, billingReturnStrings);

  const handleManagePlan = () => {
    router.push('/settings/plans');
  };

  // With plan billing on Mollie a top-up is invoiced with VAT, so it is refused
  // (400 BILLING_DETAILS_REQUIRED) until the billing details are complete:
  // the dialog opens, and the purchase continues once it saves.
  const detailsGate = useBillingDetailsGate(ts.mollie.billingDetailsRequired);
  const handleBuyCredits = async (amount: number) => {
    try {
      const { url } = await buyCreditsMutation.mutateAsync(amount);
      if (url) {
        window.location.href = url;
      } else {
        toast.error(ts.creditsWallet.purchaseFailed);
      }
    } catch (err) {
      if (detailsGate.intercept(err, () => void handleBuyCredits(amount))) {
        setBuyCreditsOpen(false);
        return;
      }
      toast.error(ts.creditsWallet.purchaseFailed);
    }
  };

  // Amounts are in cents; format them in the UI language (en: "$0.00").
  const formatCurrency = (amount: number, currency: string = 'eur') =>
    formatBillingAmount(amount, currency, language);

  if (loading) {
    return <SettingsBillingSkeleton />;
  }

  if (!canReadBilling) {
    return (
      <AccessDeniedEmptyState
        description={st('sweep.settings.billingPage.accessDeniedDescription')}
        permission="billing:read"
        pageLabel={st('sweep.settings.billingPage.pageLabel')}
      />
    );
  }

  // Sections below read the same queries. Drawing them after a failure asks
  // again, which brings the skeleton back and removes them: a loop. So a query
  // that failed with nothing to show gets an error and a retry (TASK-860).
  const failedQueries = planQueries.filter(failedWithoutData);
  if (failedQueries.length > 0) {
    return (
      <div className="space-y-6 max-w-4xl">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{ts.title}</h1>
          <p className="text-muted-foreground">{ts.description}</p>
        </div>
        <ErrorState onRetry={() => failedQueries.forEach((query) => void query.refetch())} />
      </div>
    );
  }

  const renewalDate = formatRenewalDate(subscription, language);

  const { membersUsed, membersTotal, membersPercentage, creditsBalance } = computeBillingUsage(subscription, planLimits);

  return (
    <div className="space-y-10 max-w-4xl">
      {/* Page Header */}
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{ts.title}</h1>
        <p className="text-muted-foreground">{ts.description}</p>
      </div>

      <MollieBillingNotices
        outstanding={subscription?.outstanding}
        scheduledChange={subscription?.scheduledChange}
        paymentMethodRequired={subscription?.paymentMethodRequired}
        planName={subscription?.planName}
        canPay={canManageBilling}
      />

      {/* Current Plan */}
      <div>
        <h2 className="text-base font-semibold mb-1">{ts.currentPlan}</h2>
        <p className="text-sm text-muted-foreground mb-4">
          {describePlanStatus(subscription, renewalDate, ts, language)}
        </p>

        <div className="border rounded-xl p-4 flex items-center justify-between">
          <div>
            <div>
              <p className="font-medium">{subscription?.planName || planLimits?.planName || ts.free}</p>
              <div className="flex items-center gap-2 mt-1">
                {subscription && (
                  <Badge variant={subscription.status === 'active' ? 'success' : 'secondary'} className="rounded-sm text-xs">
                    {subscription.cancelAtPeriodEnd ? ts.canceling : subscriptionStatusLabel(subscription.status, ts)}
                  </Badge>
                )}
                {subscription?.cycle && (
                  <span className="text-xs text-muted-foreground">{subscriptionCycleLabel(subscription.cycle, ts)}</span>
                )}
              </div>
            </div>
          </div>
          {canManageBilling && (
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={handleManagePlan}>
                {ts.changePlan}
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* Usage */}
      <div>
        <h2 className="text-base font-semibold mb-1">{ts.usage}</h2>
        <p className="text-sm text-muted-foreground mb-4">{ts.usageDescription}</p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* Members / Seats */}
          <div className="border rounded-xl px-4 pt-3.5 pb-[18px] flex flex-col">
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm font-medium">{ts.seats}</span>
              {/* On a running plan (free seats too), seats change in place; the plans page can't pick the current plan again. */}
              {canManageBilling && hasRunningPlan(subscription) && !subscription?.flatPrice ? (
                <ManageSeatsAction subscription={subscription} planLimits={planLimits} className="h-7 text-xs" openOnMount={searchParams.get('action') === 'buy-seats'} />
              ) : (
                <Button variant="outline" size="sm" className="h-7 text-xs" onClick={handleManagePlan}>{t.settings.actions.upgrade}</Button>
              )}
            </div>
            <p className="text-sm text-muted-foreground mb-2">
              {membersUsed} / {membersTotal ?? '\u221E'}
            </p>
            <div className="mt-auto">
              {!!membersTotal && <Progress value={membersPercentage} className="h-1" />}
            </div>
          </div>

          {/* Credits — prepaid wallet */}
          <div className="border rounded-xl px-4 pt-3.5 pb-[18px] flex flex-col">
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm font-medium">{ts.credits}</span>
              {canManageBilling && (
                <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => setBuyCreditsOpen(true)}>
                  {ts.creditsWallet.topUp}
                </Button>
              )}
            </div>
            <p className="text-lg font-semibold">
              {(creditsWallet?.currentBalance ?? creditsBalance).toLocaleString(getIntlLocale(getLocale()))}
              <span className="text-sm font-normal text-muted-foreground ml-1">
                {ts.creditsWallet.creditsUnit} (
                {formatBillingAmount(topUpPriceCents(creditsWallet?.currentBalance ?? creditsBalance), 'EUR', language)})
              </span>
            </p>
            {creditsWallet?.currentBalance === 0 ? (
              <p className="text-xs text-muted-foreground mt-1">{ts.creditsWallet.noCredits}</p>
            ) : creditsWallet?.isLow && (
              <p className="text-xs text-yellow-600 dark:text-yellow-500 mt-1">{ts.creditsWallet.lowBalance}</p>
            )}
          </div>

        </div>
      </div>

      {/* Extra members and storage by the month, where the plan offers them */}
      {subscription?.extras && (
        <PlanExtras
          extras={subscription.extras}
          withdrawUntil={subscription.consumer?.order.withdrawUntil ?? null}
          canManage={canManageBilling}
          billingDetails={billingDetails}
          openOnMount={searchParams.get('action') === 'extra-member' ? 'member' : undefined}
        />
      )}

      {/* This month's use of each metered feature (ADR BILL-017) */}
      <UsageMetersSection
        meters={planLimits?.meters}
        period={planLimits?.usagePeriod}
        allowances={planLimits?.allowances}
      />

      {/* Auto top-up: only where plans are billed through Mollie */}
      <AutoTopUpSettings
        canManage={canManageBilling}
        priceNote={billingProvider() === 'mollie' ? ts.mollie.excludingVat : undefined}
      />

      <PhoneNumbersSection
        phoneNumbers={phoneNumbers}
        phoneSubscription={phoneSubscription}
        formatCurrency={formatCurrency}
        canManage={canManageBilling}
      />

      {/* Domains */}
      <div>
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold">{ts.domainsSection}</h2>
            <span className="text-[11px] font-mono text-gray-600 dark:text-muted-foreground bg-gray-100 dark:bg-secondary border border-gray-200 dark:border-border w-[18px] h-[18px] flex items-center justify-center rounded-[5px]">{domains.length}</span>
          </div>
          {canManageBilling && (
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => router.push('/weldhost/domains')}>
                {t.settings.actions.manage}
              </Button>
              <Button variant="outline" size="sm" onClick={() => router.push('/weldhost/domains/register')}>
                <Plus className="w-3.5 h-3.5 mr-0.5" />
                {ts.registerDomain}
              </Button>
            </div>
          )}
        </div>

        <DomainsTable domains={domains} />
      </div>

      {/* Payment Methods */}
      <PaymentMethodsSection canManage={canManageBilling} />

      {/* Billing Details */}
      <div>
        <div className="flex items-center justify-between mb-1">
          <h2 className="text-base font-semibold">{ts.billingDetails}</h2>
          {canManageBilling && (
            <Button variant="outline" size="sm" onClick={() => setBillingDialogOpen(true)}>
              {t.common.actions.edit}
            </Button>
          )}
        </div>
        <p className="text-sm text-muted-foreground mb-4">{ts.billingDetailsDescription}</p>

        <div className="overflow-hidden rounded-md border">
          <Table>
            <TableBody>
              <TableRow>
                <TableCell className="h-[42px] py-0 px-3">
                  <span className="text-sm text-muted-foreground">{t.common.labels.email}</span>
                </TableCell>
                <TableCell className="h-[42px] py-0 px-3 text-right">
                  <span className="text-sm">{billingDetails.email || '\u2014'}</span>
                </TableCell>
              </TableRow>
              <TableRow>
                <TableCell className="h-[42px] py-0 px-3">
                  <span className="text-sm text-muted-foreground">{ts.companyName}</span>
                </TableCell>
                <TableCell className="h-[42px] py-0 px-3 text-right">
                  <span className="text-sm">{billingDetails.company || '\u2014'}</span>
                </TableCell>
              </TableRow>
              <TableRow>
                <TableCell className="h-[42px] py-0 px-3">
                  <span className="text-sm text-muted-foreground">{t.common.labels.address}</span>
                </TableCell>
                <TableCell className="h-[42px] py-0 px-3 text-right">
                  <span className="text-sm">
                    {formatBillingAddress(billingDetails, language) || '\u2014'}
                  </span>
                </TableCell>
              </TableRow>
              <TableRow>
                <TableCell className="h-[42px] py-0 px-3">
                  <span className="text-sm text-muted-foreground">{ts.vatNumber}</span>
                </TableCell>
                <TableCell className="h-[42px] py-0 px-3 text-right">
                  <span className={`text-sm ${!billingDetails.vatNumber ? 'text-muted-foreground' : ''}`}>
                    {billingDetails.vatNumber || ts.notProvided}
                  </span>
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </div>
      </div>

      {/* History */}
      <div>
        <h2 className="text-base font-semibold mb-1">{ts.history}</h2>
        <p className="text-sm text-muted-foreground mb-4">{ts.historyDescription}</p>

        <div className="overflow-hidden rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{ts.reference}</TableHead>
                <TableHead>{ts.total}</TableHead>
                <TableHead>{ts.date}</TableHead>
                <TableHead>{t.common.labels.status}</TableHead>
                <TableHead></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {invoices.length > 0 ? (
                invoices.map((invoice) => (
                  <TableRow key={invoice.id}>
                    <TableCell className="h-[42px] py-0 px-3">
                      <span className="font-medium text-sm">{invoice.number || invoice.id}</span>
                    </TableCell>
                    <TableCell className="h-[42px] py-0 px-3">
                      <span className="text-sm">{formatCurrency(invoice.amount, invoice.currency)}</span>
                    </TableCell>
                    <TableCell className="h-[42px] py-0 px-3">
                      <span className={`text-sm tabular-nums${invoice.createdAt ? '' : ' text-muted-foreground'}`}>
                        {invoice.createdAt ? formatDate(invoice.createdAt) : '\u2014'}
                      </span>
                    </TableCell>
                    <TableCell className="h-[42px] py-0 px-3">
                      <Badge
                        variant="outline"
                        className={`rounded-sm text-xs ${
                          invoice.status === 'paid'
                            ? 'bg-green-50 text-green-700 border-green-200 dark:bg-green-950/30 dark:text-green-400 dark:border-green-800'
                            : ''
                        }`}
                      >
                        {invoiceStatusLabel(invoice.status, ts.invoiceStatuses)}
                      </Badge>
                    </TableCell>
                    <TableCell className="h-[42px] py-0 px-3">
                      <div className="flex justify-end">
                        {invoice.pdfUrl && (
                          <a
                            href={invoice.pdfUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => onInvoiceLinkClick(e, invoice.pdfUrl ?? '')}
                            className="text-muted-foreground hover:text-foreground transition-colors"
                          >
                            <Download className="h-4 w-4" />
                          </a>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              ) : (
                <TableRow>
                  <TableCell colSpan={5} className="h-24 text-center text-muted-foreground">
                    {ts.noInvoices}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      {canManageBilling && subscription && <EndPlan subscription={subscription} />}

      {/* Update Billing Details Dialog — edits its own copy of the saved details. */}
      <BillingDetailsDialog
        open={billingDialogOpen}
        onOpenChange={setBillingDialogOpen}
        details={billingDetails}
      />

      {/* The same dialog, opened by a top-up refused for missing billing details. */}
      <BillingDetailsDialog {...detailsGate.dialogProps} details={billingDetails} />

      <BuyCreditsDialog
        open={buyCreditsOpen}
        onOpenChange={setBuyCreditsOpen}
        balance={creditsWallet?.currentBalance ?? 0}
        pending={buyCreditsMutation.isPending}
        onBuy={(amount) => void handleBuyCredits(amount)}
        priceNote={billingProvider() === 'mollie' ? ts.mollie.excludingVat : undefined}
      />
    </div>
  );
}

/**
 * Without plans and invoices (the Kubernetes editions, where `billing` is
 * unavailable) the page is the credit balance and its top-up; the route is
 * offered only with `credit-top-up` then (`lib/edition-routes.ts`).
 */
export default function BillingSettingsPage() {
  if (!isFeatureAvailable('billing')) return <CreditsWalletSettings />;
  return <BillingSettings />;
}

/**
 * A partner-managed workspace is billed by its partner: it sees who to contact
 * and what its licence includes instead of plans, checkout and invoices. The
 * direct-billing queries only mount for workspaces that are billed directly.
 */
function BillingSettings() {
  const { data: managed, isLoading } = useManagedBilling();

  if (isLoading) return <SettingsBillingSkeleton />;
  if (managed) return <ManagedBillingView info={managed} />;
  return <DirectBillingSettings />;
}
