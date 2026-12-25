
import { keepPreviousData, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAppApiClient } from '@/lib/api/use-app-api';
import { isFeatureAvailable } from '@/lib/edition';
import { useWorkspaceUrl } from '@/hooks/use-workspace-url';
import type {
  BillingCheckoutResult,
  BillingCheckoutStatusResponse,
  BillingFreeCodeRequest,
  BillingExtraKind,
  BillingExtraResult,
  BillingFreeResult,
  BillingTrialRequest,
  BillingTrialResult,
  BillingPaymentMethodResponse,
  BillingSubscriptionResponse,
  BillingVatPreview,
  BillingVatQuestion,
  PhoneSubscriptionResponse,
} from '@/lib/api/domains/billing';
import type { Billing } from '@/lib/api/types/apps/billing.types';
import type { AutoTopUpSettings, AutoTopUpUpdate } from '@weldsuite/app-api-client/schemas/credits';
import { asText } from '@weldsuite/text';

// =============================================================================
// Query Keys
// =============================================================================

export const billingKeys = {
  all: ['billing'] as const,
  subscription: () => [...billingKeys.all, 'subscription'] as const,
  invoices: (limit?: number) => [...billingKeys.all, 'invoices', limit] as const,
  payments: (filters?: Record<string, unknown>) => [...billingKeys.all, 'payments', filters] as const,
  limits: () => [...billingKeys.all, 'limits'] as const,
  phoneSubscription: () => [...billingKeys.all, 'phone-subscription'] as const,
  paymentMethods: () => [...billingKeys.all, 'payment-methods'] as const,
  seatPrice: () => [...billingKeys.all, 'seat-price'] as const,
  vat: () => [...billingKeys.all, 'vat'] as const,
};

const creditsKeys = {
  all: ['credits'] as const,
  balance: () => [...creditsKeys.all, 'balance'] as const,
  transactions: (filters?: Record<string, unknown>) => [...creditsKeys.all, 'transactions', filters] as const,
  availability: (amount: number) => [...creditsKeys.all, 'availability', amount] as const,
  rates: () => [...creditsKeys.all, 'rates'] as const,
  usage: () => [...creditsKeys.all, 'usage'] as const,
  subscription: () => [...creditsKeys.all, 'subscription'] as const,
  autoTopUp: () => [...creditsKeys.all, 'auto-top-up'] as const,
};

// =============================================================================
// Helper to build query string
// =============================================================================

function buildQueryString(params: Record<string, unknown>): string {
  const queryParams = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      queryParams.set(key, asText(value));
    }
  }
  const query = queryParams.toString();
  return query ? `?${query}` : '';
}

// =============================================================================
// Billing Queries
// =============================================================================

export function useSubscription(options?: { refetchInterval?: number | false }) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: billingKeys.subscription(),
    refetchInterval: options?.refetchInterval,
    // Edition flags (4.F3): no Stripe billing, so no subscription (and no
    // post-trial lock, which reads this on every page).
    enabled: isFeatureAvailable('billing'),
    queryFn: async () => {
      const client = await getClient();
      // Unwrapped: the legacy worker returned the subscription at the top level, and
      // consumers (workspace-lock-gate) read its fields directly. app-api wraps
      // it in `{ data }`, so unwrap here to keep the hook's value identical.
      const res = await client.get<{ data: BillingSubscriptionResponse }>('/billing/subscription');
      return res.data;
    },
  });
}

/**
 * Plans catalog + the caller's subscription, from the same payload the
 * "Plans" settings page (`BillingSettingsSection`) loads directly via
 * `useAppApiClient()`. Exposed as a query hook too so callers that only need
 * a read (e.g. `WorkspaceLockGate` resolving the Business plan id to start
 * checkout) don't have to duplicate the fetch.
 */
export function useBillingPlans(enabled = true) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: [...billingKeys.all, 'plans-page'] as const,
    queryFn: async () => {
      const client = await getClient();
      const res = await client.get<{
        data?: {
          plans: Billing.BillingPlan[];
          subscription: Billing.Subscription | null;
          /** Set when this person proves a mobile number, of one of these countries, before they start on Free. */
          freePhone?: { countries: string[] } | null;
        };
      }>('/billing/plans-page');
      return res.data ?? { plans: [], subscription: null, freePhone: null };
    },
    enabled,
  });
}

export function useInvoices(limit?: number) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: billingKeys.invoices(limit),
    queryFn: async () => {
      const client = await getClient();
      const query = buildQueryString({ limit });
      return client.get<{ data: unknown[] }>(`/billing/invoices${query}`);
    },
  });
}
export function usePlanLimits(enabled = true) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: billingKeys.limits(),
    enabled,
    queryFn: async () => {
      const client = await getClient();
      // The endpoint bundles current-plan feature flags (e.g. removeBranding)
      // alongside the usage limits — Billing.PlanLimits only models the latter.
      return client.get<{ data: (Billing.PlanLimits & { removeBranding?: boolean }) | null }>('/billing/limits');
    },
  });
}

/**
 * Phone-number subscription cost, for the billing page's phone-cost row.
 *
 * Served by app-api `GET /billing/phone-subscription`, which proxies to
 * billing-worker (Stripe is the source of truth for `totalMonthly`). The
 * browser never calls billing-worker directly.
 *
 * Kept wrapped in `{ data }` because the billing page reads `phoneSubData?.data`.
 */
export function usePhoneSubscription() {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: billingKeys.phoneSubscription(),
    queryFn: async () => {
      const client = await getClient();
      return client.get<{ data: PhoneSubscriptionResponse }>('/billing/phone-subscription');
    },
  });
}

/** One seat on the active Stripe subscription, as app-api `GET /billing/seat-price` returns it. */
export interface SeatPrice {
  /** Per seat per `interval`, in cents. */
  amount: number;
  currency: string;
  interval: 'month' | 'year';
}

/**
 * What a seat costs on the workspace's existing subscription, in the currency
 * it was bought in. Manage Seats prices from this rather than from the plan
 * offer, which follows the workspace's current billing country. `null` when
 * there is no subscription.
 */
/**
 * The VAT the next Mollie checkout charges and the VAT number it rests on
 * (`GET /billing/vat`, Rust only): the checkout summary shows it before the
 * customer goes to Mollie. Enable it only where `billingProvider()` is
 * `mollie`; Global has no such route.
 *
 * With a `question`, the VAT of that country and VAT number instead of the
 * saved ones: billing details being typed. Until the next answer arrives the
 * last one stays (`isPlaceholderData`), so the summary doesn't jump.
 */
/** `?country=&vatNumber=` for a question (the number only when there is one), nothing without. */
function vatQuestionSearch(question?: BillingVatQuestion | null): string {
  if (!question) return '';
  const params = new URLSearchParams({ country: question.country });
  if (question.vatNumber) params.set('vatNumber', question.vatNumber);
  return `?${params}`;
}

export function useBillingVat(enabled = true, question?: BillingVatQuestion | null) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: question ? [...billingKeys.vat(), question.country, question.vatNumber] : billingKeys.vat(),
    queryFn: async () => {
      const client = await getClient();
      const res = await client.get<{ data: BillingVatPreview }>(`/billing/vat${vatQuestionSearch(question)}`);
      return res.data;
    },
    enabled,
    // VIES is asked on every read: keep one answer while the dialog is open.
    staleTime: 60_000,
    retry: false,
    placeholderData: question ? keepPreviousData : undefined,
  });
}

/** Asks `GET /billing/vat` again: after the billing details (country, VAT number) changed. */
export function useRefreshBillingVat() {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: billingKeys.vat() });
}

export function useSeatPrice(enabled = true) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: billingKeys.seatPrice(),
    queryFn: async () => {
      const client = await getClient();
      const res = await client.get<{ data: SeatPrice | null }>('/billing/seat-price');
      return res.data ?? null;
    },
    enabled,
  });
}

// =============================================================================
// Credits Queries
// =============================================================================

export function useCreditsBalance() {
  // Canonical credits surface lives in app-api (prepaid wallet semantics).
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: creditsKeys.balance(),
    queryFn: async () => {
      const client = await getClient();
      return client.get<{ data: unknown }>('/credits/balance');
    },
  });
}

// =============================================================================
// Billing Mutations
// =============================================================================

export function useChangePlan() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    // `/api/billing/checkout` validates `{ planId, seats, cycle }` and answers
    // `{ data: { url } }`. Callers historically disagreed on the field names
    // (pricing-dialog sends seatCount/billingCycle, billing-settings-section sends
    // seats/cycle), so normalize here rather than churn call sites, and unwrap the
    // envelope so `result.url` keeps working exactly as it did on the legacy worker.
    mutationFn: async (data: Record<string, unknown>) => {
      const client = await getClient();
      const body = {
        planId: data.planId,
        seats: data.seats ?? data.seatCount,
        cycle: data.cycle ?? (data.billingCycle === 'annually' ? 'yearly' : data.billingCycle),
        ...(data.successUrl ? { successUrl: data.successUrl } : {}),
        ...(data.cancelUrl ? { cancelUrl: data.cancelUrl } : {}),
      };
      // Stripe always answers `{ url }`. A running Mollie subscription can change in
      // place (`success`, `scheduled` + `effectiveAt`) or ask for a payment first
      // (`paymentRequired` + `paymentUrl`).
      const res = await client.post<{ data: BillingCheckoutResult }>('/billing/checkout', body);
      return res.data;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: billingKeys.all });
    },
  });
}

/**
 * Starts the free trial (`POST /billing/trial`, owners and admins): answers
 * Mollie's hosted card checkout, which the caller redirects the browser to.
 * 400 `BILLING_DETAILS_REQUIRED` (see `useBillingDetailsGate`) and 409
 * `TRIAL_UNAVAILABLE` arrive as errors.
 */
export function useStartTrial() {
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async (body: BillingTrialRequest) => {
      const client = await getClient();
      const res = await client.post<{ data: BillingTrialResult }>('/billing/trial', body);
      return res.data;
    },
  });
}

/**
 * `POST /billing/free`: puts a private person's new workspace on their free
 * plan, without a payment method. `code` is the one `useSendFreeCode` texted,
 * for somebody who has to prove a number. 409 `FREE_UNAVAILABLE` and
 * `FREE_ALREADY_USED` arrive as errors. It is done once the subscription is
 * read again, which takes the trial screen away.
 */
export function useStartFreePlan() {
  const { getClient } = useAppApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (code?: string) => {
      const client = await getClient();
      const res = await client.post<{ data: BillingFreeResult }>('/billing/free', code ? { code } : {});
      return res.data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: billingKeys.all }),
  });
}

/** `POST /billing/free/code`: texts the code that proves a mobile number for the free plan. */
export function useSendFreeCode() {
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async (body: BillingFreeCodeRequest) => {
      const client = await getClient();
      await client.post('/billing/free/code', body);
    },
  });
}

/** How the Mollie checkout a person returned to (`?checkout=<id>`) ended; polls while it is open. */
export function useBillingCheckoutStatus(checkoutId: string | null) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: [...billingKeys.all, 'checkout', checkoutId] as const,
    enabled: checkoutId !== null,
    queryFn: async () => {
      const client = await getClient();
      const res = await client.get<{ data?: BillingCheckoutStatusResponse }>(
        `/billing/checkout/${encodeURIComponent(checkoutId ?? '')}`,
      );
      return res.data ?? null;
    },
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === 'paid' || status === 'failed' || status === 'canceled' || status === 'expired' ? false : 2000;
    },
  });
}

export function useUpdateSeats() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    // The route is POST (not PATCH) and takes `{ seatCount }` on both workers — the
    // old PATCH + `{ seats }` call never matched anything. The hook's `{ seats }`
    // argument stays as-is for callers; it maps to the wire name here. The reply is
    // re-shaped to the legacy top-level `{ success, purchasedSeats, paymentUrl? }`
    // that billing-settings-section reads.
    mutationFn: async (data: { seats: number }) => {
      const client = await getClient();
      const res = await client.post<{
        data: {
          purchasedSeats: number;
          paymentRequired?: boolean;
          paymentUrl?: string | null;
          /** A decrease that waits for the period end (Mollie). */
          effectiveAt?: string | null;
        };
      }>('/billing/seats', { seatCount: data.seats });
      return { success: true, ...res.data };
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: billingKeys.subscription() });
      void qc.invalidateQueries({ queryKey: billingKeys.limits() });
    },
  });
}

/** Sets how many of an extra the workspace wants: more is charged at once, fewer ends later or is paid back. */
export function useUpdateExtras() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: { kind: BillingExtraKind; quantity: number }) => {
      const client = await getClient();
      const res = await client.post<{ data: BillingExtraResult }>('/billing/extras', data);
      return res.data;
    },
    // After a refusal too: the quantity or the price may have changed meanwhile.
    onSettled: () => qc.invalidateQueries({ queryKey: billingKeys.all }),
  });
}

export function useCancelSubscription() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const client = await getClient();
      // Unwrapped to the legacy top-level `{ success: true }`.
      const res = await client.post<{ data: { success: boolean } }>('/billing/cancel', {});
      return res.data;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: billingKeys.subscription() });
    },
  });
}

/** Leaves the plan now, and pays back: what a private person can do besides cancelling. Cents, VAT included. */
function useLeavePlan(path: '/billing/withdraw' | '/billing/end-now') {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const client = await getClient();
      const res = await client.post<{ data: { success: boolean; refund: number } }>(path, {});
      return res.data;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: billingKeys.all });
    },
  });
}

/** Withdraws from the contract, within its first 14 days. */
export const useWithdrawFromPlan = () => useLeavePlan('/billing/withdraw');

/** Stops a yearly plan today, after its first year. */
export const useEndPlanNow = () => useLeavePlan('/billing/end-now');

export function useReactivateSubscription() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const client = await getClient();
      const res = await client.post<{ data: { success: boolean } }>('/billing/reactivate', {});
      return res.data;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: billingKeys.subscription() });
    },
  });
}// =============================================================================
// Payment Methods
//
// Stripe is the source of truth — there is no local mirror, so every mutation
// invalidates the list rather than patching a cached copy.
// =============================================================================

export function usePaymentMethods(enabled = true) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: billingKeys.paymentMethods(),
    queryFn: async () => {
      const client = await getClient();
      const res = await client.get<{ data: BillingPaymentMethodResponse[] }>(
        '/billing/payment-methods',
      );
      return res.data ?? [];
    },
    enabled,
  });
}

/**
 * Start adding a payment method: answers the `url` of Mollie's hosted checkout
 * that creates a new mandate, which the caller redirects to.
 *
 * Deliberately a mutation, not a query: each checkout is minted when the
 * person asks for it rather than cached.
 */
export function useCreateSetupIntent() {
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async () => {
      const client = await getClient();
      const res = await client.post<{ data: { url?: string } }>(
        '/billing/payment-methods/setup-intent',
        {},
      );
      return res.data;
    },
  });
}

export function useSetDefaultPaymentMethod() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (paymentMethodId: string) => {
      const client = await getClient();
      // `partial` is true when the customer default was written but at least
      // one live subscription rejected it — those keep charging the old method.
      const res = await client.post<{
        data: { success: boolean; id: string; partial: boolean };
      }>(`/billing/payment-methods/${paymentMethodId}/default`, {});
      return res.data;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: billingKeys.paymentMethods() });
      // The paywall gate keys off whether a method is on file.
      void qc.invalidateQueries({ queryKey: billingKeys.subscription() });
    },
  });
}

export function useRemovePaymentMethod() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (paymentMethodId: string) => {
      const client = await getClient();
      await client.delete(`/billing/payment-methods/${paymentMethodId}`);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: billingKeys.paymentMethods() });
      void qc.invalidateQueries({ queryKey: billingKeys.subscription() });
    },
  });
}

/**
 * Start a prepaid credit top-up of `amount` credits (a cent each before VAT,
 * ADR BILL-016): the caller receives `{ url }`, Mollie's hosted checkout, and
 * should navigate to it.
 *
 * `POST /credits/checkout` creates the Mollie payment, and Mollie returns to
 * `successUrl` with `&checkout=<id>` (see `app/settings/billing/credit-checkout-return.ts`).
 */
export function useBuyCredits() {
  const { getClient } = useAppApiClient();
  const workspaceUrl = useWorkspaceUrl();
  return useMutation({
    // `returnPath`: the page the checkout comes back to (default: Settings > Billing), for a
    // purchase that stops for lack of tokens and goes on afterwards.
    mutationFn: async (input: number | { amount: number; returnPath?: string }) => {
      const { amount, returnPath = '/settings/billing' } =
        typeof input === 'number' ? { amount: input } : input;
      const client = await getClient();
      const res = await client.post<{ data: { url: string } }>('/credits/checkout', {
        amount,
        successUrl: workspaceUrl(`${returnPath}?credits=success`),
        cancelUrl: workspaceUrl(`${returnPath}?credits=cancelled`),
      });
      return res.data;
    },
  });
}

/**
 * The wallet's auto top-up (ADR BILL-018): buys credits on the plan's Mollie
 * payment method when the balance drops below a set level, at most once a
 * day. Needs `billing:manage`.
 */
export function useAutoTopUp(enabled = true) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: creditsKeys.autoTopUp(),
    queryFn: async () => {
      const client = await getClient();
      const res = await client.get<{ data: AutoTopUpSettings }>('/credits/auto-top-up');
      return res.data;
    },
    enabled,
  });
}

/** Saves the auto top-up; the answer is the settings as they now stand. */
export function useUpdateAutoTopUp() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: AutoTopUpUpdate) => {
      const client = await getClient();
      const res = await client.put<{ data: AutoTopUpSettings }>('/credits/auto-top-up', body);
      return res.data;
    },
    onSuccess: (settings) => {
      qc.setQueryData(creditsKeys.autoTopUp(), settings);
    },
  });
}