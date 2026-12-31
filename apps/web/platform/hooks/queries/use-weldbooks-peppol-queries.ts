/**
 * Query hooks of Peppol e-invoicing. Served by the Rust backend only: gate
 * the screens on `isPeppolAvailable()`. Keys sit under `['accounting', ...]`,
 * so the entity switch resets them with the rest.
 */
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { peppolApi, type PeppolSettings, type PeppolState } from '@/lib/api/domains/weldbooks-peppol';
import { isFeatureAvailable } from '@/lib/edition';

/** Whether this deployment sends and receives e-invoices over Peppol. */
export function isPeppolAvailable(): boolean {
  return isFeatureAvailable('books-peppol');
}

export const peppolKeys = {
  all: ['accounting', 'peppol'] as const,
  state: () => [...peppolKeys.all, 'state'] as const,
  invoice: (id: string) => [...peppolKeys.all, 'invoice', id] as const,
};

/** What a received e-invoice adds to. */
const RECEIVED_IN = [
  ['accounting', 'documents'],
  ['accounting', 'bills'],
  ['accounting', 'todo'],
] as const;

/** Every change of the registration answers the new state; the invoices ask again. */
function storeState(qc: QueryClient, state: PeppolState) {
  qc.setQueryData(peppolKeys.state(), state);
  void qc.invalidateQueries({ queryKey: [...peppolKeys.all, 'invoice'] });
}

function dropReceived(qc: QueryClient) {
  for (const queryKey of RECEIVED_IN) void qc.invalidateQueries({ queryKey });
}

export function usePeppolState() {
  return useQuery({
    queryKey: peppolKeys.state(),
    queryFn: async () => (await peppolApi.get()).data,
    enabled: isPeppolAvailable(),
    staleTime: 30_000,
  });
}

export function useRegisterPeppol() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => (await peppolApi.register()).data,
    onSuccess: (state) => storeState(qc, state),
    // A try that broke off has left its mark on the registration.
    onError: () => void qc.invalidateQueries({ queryKey: peppolKeys.state() }),
  });
}

export function useLeavePeppol() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => (await peppolApi.leave()).data,
    onSuccess: (state) => {
      storeState(qc, state);
      dropReceived(qc);
    },
  });
}

export function useUpdatePeppolSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (patch: Partial<PeppolSettings>) => (await peppolApi.updateSettings(patch)).data,
    onSuccess: (state) => qc.setQueryData(peppolKeys.state(), state),
  });
}

export function useCheckPeppolInbox() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => (await peppolApi.checkInbox()).data.received,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: peppolKeys.state() });
      dropReceived(qc);
    },
  });
}

/** Whether this invoice can go over Peppol, and what became of it. */
export function useInvoicePeppol(id: string, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: peppolKeys.invoice(id),
    queryFn: async () => (await peppolApi.invoice(id)).data,
    enabled: (options.enabled ?? true) && isPeppolAvailable(),
    staleTime: 60_000,
  });
}

export function useSendInvoiceOverPeppol() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => (await peppolApi.sendInvoice(id)).data.peppol,
    onSettled: (_message, _error, id) => {
      void qc.invalidateQueries({ queryKey: peppolKeys.invoice(id) });
      void qc.invalidateQueries({ queryKey: ['accounting', 'invoices'] });
    },
  });
}
