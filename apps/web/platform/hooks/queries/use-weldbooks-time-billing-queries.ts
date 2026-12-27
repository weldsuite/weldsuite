/**
 * Query hooks of time billing (phase 6): the unbilled time per customer,
 * invoicing it once, and a project's invoicing figures. Served by the Rust
 * backend only: gate the screens on `isTimeBillingAvailable()`.
 *
 * Keys sit under `['accounting', 'time-billing']`, so the entity switch resets
 * them with the rest.
 */
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  timeBillingApi,
  type InstallmentInput,
  type InvoiceFromTimeInput,
  type UnbilledParams,
} from '@/lib/api/domains/weldbooks-time-billing';
import { isFeatureAvailable } from '@/lib/edition';
import { accountingKeys } from './use-accounting-queries';
import { projectKeys } from './use-projects-queries';
import { todoKeys } from './use-weldbooks-todo-queries';

/** Whether this deployment bills time (the Rust backend only). */
export function isTimeBillingAvailable(): boolean {
  return isFeatureAvailable('books-time-billing');
}

export const timeBillingKeys = {
  all: [...accountingKeys.all, 'time-billing'] as const,
  unbilled: (params: UnbilledParams) => [...timeBillingKeys.all, 'unbilled', params] as const,
  projectFinance: (projectId: string) => [...timeBillingKeys.all, 'project-finance', projectId] as const,
  installments: (projectId: string) => [...timeBillingKeys.all, 'installments', projectId] as const,
};

/** The billable time not on an invoice yet, per customer (and currency), with its entries. */
export function useUnbilledTime(params: UnbilledParams = {}, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: timeBillingKeys.unbilled(params),
    queryFn: async () => (await timeBillingApi.unbilled(params)).data,
    enabled: (options.enabled ?? true) && isTimeBillingAvailable(),
  });
}

/** Invoiced, in draft and unbilled amounts of a project, and its costs. */
export function useProjectInvoicing(projectId: string, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: timeBillingKeys.projectFinance(projectId),
    queryFn: async () => (await timeBillingApi.projectFinance(projectId)).data,
    enabled: !!projectId && (options.enabled ?? true) && isTimeBillingAvailable(),
  });
}

/**
 * What invoicing hours touches: the unbilled lists and the project figures, the invoices, the
 * customer's page, the time entries WeldFlow shows (now read-only), the to-process counts and the
 * overview.
 */
export function invalidateAfterTimeInvoice(qc: QueryClient, contactId?: string) {
  void qc.invalidateQueries({ queryKey: timeBillingKeys.all });
  void qc.invalidateQueries({ queryKey: accountingKeys.invoices.all });
  if (contactId) void qc.invalidateQueries({ queryKey: accountingKeys.customers.detail(contactId) });
  else void qc.invalidateQueries({ queryKey: accountingKeys.customers.all });
  void qc.invalidateQueries({ queryKey: todoKeys.all });
  void qc.invalidateQueries({ queryKey: accountingKeys.dashboard() });
  void qc.invalidateQueries({
    queryKey: projectKeys.all,
    predicate: (query) => query.queryKey.includes('time-entries'),
  });
}

/** Makes a draft invoice of the entries, or adds them to a draft of the same customer. */
export function useInvoiceFromTime(contactId?: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: InvoiceFromTimeInput) => timeBillingApi.invoiceFromTime(input).then((res) => res.data),
    onSuccess: () => invalidateAfterTimeInvoice(qc, contactId),
    // A refusal (entries invoiced in the meantime) means the list is stale.
    onError: () => void qc.invalidateQueries({ queryKey: timeBillingKeys.all }),
  });
}

/** The price of a project and the installments that invoice it. */
export function useProjectInstallments(projectId: string, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: timeBillingKeys.installments(projectId),
    queryFn: async () => (await timeBillingApi.installments(projectId)).data,
    enabled: !!projectId && (options.enabled ?? true) && isTimeBillingAvailable(),
  });
}

/** Changes to a project's installments. A refusal (invoiced in the meantime) also means the list is stale. */
function useInstallmentMutation<TInput, TResult>(projectId: string, mutationFn: (input: TInput) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn,
    onSettled: () => qc.invalidateQueries({ queryKey: timeBillingKeys.installments(projectId) }),
  });
}

/** Sets the project's fixed price; `null` clears it. */
export function useSetProjectPrice(projectId: string) {
  return useInstallmentMutation(projectId, (price: string | null) => timeBillingApi.setProjectPrice(projectId, price));
}

/** Adds an installment, or changes the one with `id`. */
export function useSaveInstallment(projectId: string) {
  return useInstallmentMutation(projectId, ({ id, input }: { id: string | null; input: InstallmentInput }) =>
    id ? timeBillingApi.updateInstallment(projectId, id, input) : timeBillingApi.addInstallment(projectId, input),
  );
}

export function useRemoveInstallment(projectId: string) {
  return useInstallmentMutation(projectId, (id: string) => timeBillingApi.removeInstallment(projectId, id));
}

/** Makes the draft invoice of an installment now. */
export function useInvoiceInstallment(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => timeBillingApi.invoiceInstallment(projectId, id).then((res) => res.data),
    onSuccess: () => invalidateAfterTimeInvoice(qc),
    onError: () => void qc.invalidateQueries({ queryKey: timeBillingKeys.installments(projectId) }),
  });
}
