
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { isApiError } from '@weldsuite/api-client';
import { useAppApi } from '@/lib/api/use-app-api';
import type {
  DomainListResponse,
  ExternalDomainInput,
} from '@weldsuite/core-api-client/schemas/domains';
import type {
  DnsRecord as DnsRecordSchema,
  DnsRecordsListResponse,
  DnsRecordsMutationResponse,
  ScannedDnsRecord as SchemaScannedDnsRecord,
  CreateDnsRecordInput as SchemaCreateDnsRecordInput,
  DnsRecordLock,
} from '@weldsuite/core-api-client/schemas/dns-records';
import type {
  CreateDomainForwardInput,
  UpdateDomainForwardInput,
} from '@weldsuite/core-api-client/schemas/domain-forwards';
import type { DnsZone } from '@weldsuite/core-api-client/schemas/dns-zones';
import { refreshAfterDelete } from '@/lib/refresh-after-delete';

// =============================================================================
// Query Keys
// =============================================================================

export const hostKeys = {
  all: ['host'] as const,
  domains: () => [...hostKeys.all, 'domains'] as const,
  domainList: (filters?: Record<string, unknown>) => [...hostKeys.domains(), 'list', filters] as const,
  domain: (id: string) => [...hostKeys.all, 'domains', id] as const,
  /** Kept outside `domain()` so invalidating the domain query cannot re-trigger zone polling. */
  zoneStatus: (domainId: string) => [...hostKeys.all, 'zone-status', domainId] as const,
  dnsZones: (domainId: string) => [...hostKeys.all, 'domains', domainId, 'dns'] as const,
  dnsRecords: (domainId: string) => [...hostKeys.all, 'domains', domainId, 'dns', 'records'] as const,
  /** Under `domain()`: the `domain_forward` events invalidate it. */
  domainForwards: (domainId: string) => [...hostKeys.all, 'domains', domainId, 'forwards'] as const,
  domainForwardsConfig: () => [...hostKeys.all, 'domain-forwards', 'config'] as const,
  domainCertificates: (domainId: string) => [...hostKeys.all, 'domains', domainId, 'certificates'] as const,
  dashboard: () => [...hostKeys.all, 'dashboard'] as const,
  dashboardChart: (days?: number) => [...hostKeys.all, 'dashboard', 'chart', days] as const,
  dashboardRecent: (limit?: number) => [...hostKeys.all, 'dashboard', 'recent', limit] as const,
  domainPricingByTld: (tld: string) => [...hostKeys.all, 'pricing', tld] as const,
  transfer: (id: string) => [...hostKeys.all, 'transfers', id] as const,
  registrationStatus: (id: string) => [...hostKeys.all, 'registrations', id, 'status'] as const,
};

// =============================================================================
// Domain queries — app-api (/api/domains)
// =============================================================================

export function useDomains(filters?: {
  page?: number;
  pageSize?: number;
  search?: string;
  status?: string;
}) {
  const { domains } = useAppApi();
  return useQuery({
    queryKey: hostKeys.domainList(filters),
    queryFn: () => domains.list(filters as never) as Promise<DomainListResponse>,
  });
}

export function useDomain(id: string, enabled = true) {
  const { domains } = useAppApi();
  return useQuery({
    queryKey: hostKeys.domain(id),
    queryFn: () => domains.get(id),
    enabled: !!id && enabled,
  });
}// =============================================================================
// DNS zone + record queries — app-api (/api/dns-zones, /api/dns-records)
// =============================================================================

/**
 * Returns the DNS zone for a domain, wrapped in the legacy
 * `{ success, data, records, templates }` shape that the existing consumers
 * still read. The records array is intentionally empty — `useDnsRecords` is
 * the dedicated hook for that.
 */
export function useDnsZones(domainId: string, enabled = true) {
  const { dnsZones } = useAppApi();
  return useQuery({
    queryKey: hostKeys.dnsZones(domainId),
    queryFn: async () => {
      try {
        const res = await dnsZones.byDomain(domainId);
        return { success: true, data: res.data as DnsZone | null, records: [], templates: [] };
      } catch {
        // Zone not yet created (pending verification) — preserve the legacy
        // "empty" shape so the UI shows the verification flow.
        return { success: true, data: null, records: [], templates: [] };
      }
    },
    enabled: !!domainId && enabled,
  });
}

// Re-export schema types under the legacy names so consumers don't churn.
export type HostDnsRecord = DnsRecordSchema;
export type { DnsRecordLock };

export function getDnsRecordLocks(record: HostDnsRecord): DnsRecordLock[] {
  const raw = (record.metadata as Record<string, unknown> | null | undefined)?.locks;
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (l): l is DnsRecordLock =>
      typeof l === 'object' && l !== null &&
      typeof (l as Record<string, unknown>).source === 'string' &&
      typeof (l as Record<string, unknown>).reason === 'string',
  );
}

export function isDnsRecordLocked(record: HostDnsRecord): boolean {
  return getDnsRecordLocks(record).length > 0;
}
export interface DnsRecordsResponse {
  success: boolean;
  data: DnsRecordsListResponse;
}

export function useDnsRecords(domainId: string, enabled = true) {
  const { dnsRecords } = useAppApi();
  return useQuery({
    queryKey: hostKeys.dnsRecords(domainId),
    queryFn: async (): Promise<DnsRecordsResponse> => {
      const res = await dnsRecords.byDomain(domainId);
      return { success: true, data: res.data };
    },
    enabled: !!domainId && enabled,
  });
}export function useToggleAutoRenew() {
  const { domains } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ domainId, enabled }: { domainId: string; enabled: boolean }) =>
      domains.toggleAutoRenew(domainId, enabled),
    onSuccess: (_data, variables) => {
      qc.invalidateQueries({ queryKey: hostKeys.domain(variables.domainId) });
      qc.invalidateQueries({ queryKey: hostKeys.domains() });
    },
  });
}

/**
 * Renew a Realtime Register domain for a year. The answer says how: `checkout`
 * (no Mollie mandate: redirect to `checkoutUrl`), `pending` (charged, renews
 * once the payment clears) or `renewed`.
 */
export function useRenewDomain() {
  const { domains } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (domainId: string) => (await domains.renew(domainId)).data,
    onSuccess: (_data, domainId) => {
      void qc.invalidateQueries({ queryKey: hostKeys.domain(domainId) });
      void qc.invalidateQueries({ queryKey: hostKeys.domains() });
      void qc.invalidateQueries({ queryKey: hostKeys.dashboard() });
    },
  });
}

/**
 * What "Renew now" charges for the domain. Asked again each time the dialog
 * opens: the VAT in it follows the billing details.
 */
export function useDomainRenewalPrice(domainId: string | null) {
  const { domains } = useAppApi();
  return useQuery({
    queryKey: [...hostKeys.domain(domainId ?? ''), 'renewal-price'],
    queryFn: async () => (await domains.renewalPrice(domainId!)).data,
    enabled: domainId !== null,
    staleTime: 0,
  });
}

/** The SSL certificates of the host names at or under the domain that apps are connected to. */
export function useDomainCertificates(domainId: string) {
  const { domains } = useAppApi();
  return useQuery({
    queryKey: hostKeys.domainCertificates(domainId),
    queryFn: async () => (await domains.certificates(domainId)).data,
    enabled: !!domainId,
  });
}

/** Remove a domain from the workspace (the backend refuses one a WeldReach mailbox still uses). */
export function useDeleteDomain() {
  const { domains } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (domainId: string) => domains.delete(domainId),
    onSuccess: (_data, domainId) => {
      refreshAfterDelete(qc, domainId, [hostKeys.domains(), hostKeys.dashboard()]);
    },
  });
}

interface ExternalDomainReserveResponse {
  data: {
    id: string;
    fullDomain: string;
    verificationRecord: { name: string; type: 'TXT'; value: string };
    [key: string]: unknown;
  };
}

export function useAddExternalDomain() {
  const { domains } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ExternalDomainInput) =>
      domains.addExternal(input) as unknown as Promise<ExternalDomainReserveResponse>,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: hostKeys.domains() });
      qc.invalidateQueries({ queryKey: hostKeys.dashboard() });
    },
  });
}

interface VerifyOwnershipResponse {
  data: {
    id: string;
    fullDomain: string;
    nameservers: string[];
    dnsZone?: { id: string; externalZoneId: string; externalNameservers: string[] } | null;
    [key: string]: unknown;
  };
}

export function useVerifyDomainOwnership() {
  const { domains } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (domainId: string) =>
      domains.verifyOwnership(domainId) as unknown as Promise<VerifyOwnershipResponse>,
    onSuccess: (_data, domainId) => {
      qc.invalidateQueries({ queryKey: hostKeys.domain(domainId) });
      qc.invalidateQueries({ queryKey: hostKeys.dnsZones(domainId) });
      qc.invalidateQueries({ queryKey: hostKeys.domains() });
      qc.invalidateQueries({ queryKey: hostKeys.dashboard() });
    },
  });
}

// =============================================================================
// DNS / refresh-zone-status / transfer mutations — app-api
// =============================================================================

export type ScannedDnsRecord = SchemaScannedDnsRecord;

export function useScanDnsRecords() {
  const { dnsRecords } = useAppApi();
  return useMutation({
    mutationFn: async (domainId: string) => {
      const res = await dnsRecords.scan(domainId);
      // Preserve legacy `{ success, data: { records } }` envelope.
      return { success: true, data: res.data };
    },
  });
}

export interface RefreshZoneStatusResponse {
  data: {
    zoneStatus: 'active' | 'pending' | 'error';
    domainStatus: string;
    providerStatus: string | null;
    nameservers?: string[];
  };
}

export function useRefreshZoneStatus(domainId: string, enabled = true) {
  const { domains } = useAppApi();
  const qc = useQueryClient();
  const zoneStatusKey = hostKeys.zoneStatus(domainId);
  return useQuery({
    queryKey: zoneStatusKey,
    queryFn: async () => {
      const previous = qc.getQueryData<RefreshZoneStatusResponse>(zoneStatusKey);
      const res = (await domains.refreshZoneStatus(domainId)) as unknown as RefreshZoneStatusResponse;
      const becameActive =
        res.data.zoneStatus === 'active' && previous?.data.zoneStatus !== 'active';
      if (becameActive) {
        // `exact: true` — a prefix invalidate on `hostKeys.domain()` would also
        // match this hook's old key and cause an infinite refetch loop.
        qc.invalidateQueries({ queryKey: hostKeys.domain(domainId), exact: true });
        qc.invalidateQueries({ queryKey: hostKeys.dnsZones(domainId) });
      }
      return res;
    },
    enabled: !!domainId && enabled,
    refetchInterval: (query) =>
      zoneStatusRefetchInterval(
        query.state.data as RefreshZoneStatusResponse | undefined,
        query.state.error,
      ),
    refetchOnWindowFocus: true,
  });
}

/**
 * How often to ask for a zone's status: every 20 seconds while it waits for
 * its delegation, not at all once it is settled. A 4xx before any answer
 * means the domain has no zone the API watches (none made yet, or one at a
 * DNS provider this deployment doesn't manage), which asking again won't
 * change; other failures are retried.
 */
export function zoneStatusRefetchInterval(
  data: RefreshZoneStatusResponse | undefined,
  error: unknown,
): number | false {
  if (!data) {
    const refused = isApiError(error) && error.status >= 400 && error.status < 500;
    return refused ? false : 20_000;
  }
  return data.data.zoneStatus === 'pending' ? 20_000 : false;
}

export function useImportDnsRecords() {
  const { dnsRecords } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      domainId,
      records,
    }: {
      domainId: string;
      records: ScannedDnsRecord[];
    }) => {
      const res = await dnsRecords.import(domainId, { records });
      return { success: true, data: res.data };
    },
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: hostKeys.dnsZones(vars.domainId) });
      qc.invalidateQueries({ queryKey: hostKeys.dnsRecords(vars.domainId) });
    },
  });
}
export type DnsRecordInput = SchemaCreateDnsRecordInput;

interface DnsRecordMutationResponse {
  success: boolean;
  data: DnsRecordsMutationResponse;
}

export function useCreateDnsRecord() {
  const { dnsRecords } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ domainId, data }: { domainId: string; data: DnsRecordInput }) => {
      const res = await dnsRecords.create(domainId, data);
      return { success: true, data: res.data } as DnsRecordMutationResponse;
    },
    onSettled: (_data, _err, variables) => {
      qc.invalidateQueries({ queryKey: hostKeys.dnsRecords(variables.domainId) });
      qc.invalidateQueries({ queryKey: hostKeys.dnsZones(variables.domainId) });
    },
  });
}

export function useUpdateDnsRecord() {
  const { dnsRecords } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      data,
    }: {
      id: string;
      domainId: string;
      data: DnsRecordInput;
    }) => {
      const res = await dnsRecords.update(id, data);
      return { success: true, data: res.data } as DnsRecordMutationResponse;
    },
    onSettled: (_data, _err, variables) => {
      qc.invalidateQueries({ queryKey: hostKeys.dnsRecords(variables.domainId) });
      qc.invalidateQueries({ queryKey: hostKeys.dnsZones(variables.domainId) });
    },
  });
}

export function useDeleteDnsRecord() {
  const { dnsRecords } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id }: { id: string; domainId: string }) => {
      const res = await dnsRecords.delete(id);
      return { success: true, data: res.data } as DnsRecordMutationResponse;
    },
    onSettled: (_data, _err, variables) => {
      qc.invalidateQueries({ queryKey: hostKeys.dnsRecords(variables.domainId) });
      qc.invalidateQueries({ queryKey: hostKeys.dnsZones(variables.domainId) });
    },
  });
}

// =============================================================================
// Domain forwarding — /api/domain-forwards
// =============================================================================

/** Whether this install forwards domains; false until known, or without the permission. */
export function useDomainForwardingAvailable(): boolean {
  const { domainForwards } = useAppApi();
  const { data } = useQuery({
    queryKey: hostKeys.domainForwardsConfig(),
    queryFn: async () => (await domainForwards.config()).data,
    staleTime: Infinity,
    retry: false,
  });
  return data?.available ?? false;
}

export function useDomainForwards(domainId: string, enabled = true) {
  const { domainForwards } = useAppApi();
  return useQuery({
    queryKey: hostKeys.domainForwards(domainId),
    queryFn: async () => (await domainForwards.list(domainId)).data,
    enabled: !!domainId && enabled,
    // The server moves a new forward along on its own.
    refetchInterval: (query) =>
      query.state.data?.some((forward) => forward.status === 'pending') ? 30_000 : false,
  });
}

/** Refetches the domain's forwards, the DNS records they write and their certificates. */
function useForwardMutation<Input>(domainId: string, mutationFn: (input: Input) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn,
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: hostKeys.domainForwards(domainId) });
      void qc.invalidateQueries({ queryKey: hostKeys.dnsRecords(domainId) });
      void qc.invalidateQueries({ queryKey: hostKeys.domainCertificates(domainId) });
    },
  });
}

export function useCreateDomainForward(domainId: string) {
  const { domainForwards } = useAppApi();
  return useForwardMutation(domainId, (input: Omit<CreateDomainForwardInput, 'domainId'>) =>
    domainForwards.create({ ...input, domainId }),
  );
}

export function useUpdateDomainForward(domainId: string) {
  const { domainForwards } = useAppApi();
  return useForwardMutation(domainId, ({ id, data }: { id: string; data: UpdateDomainForwardInput }) =>
    domainForwards.update(id, data),
  );
}

export function useRefreshDomainForward(domainId: string) {
  const { domainForwards } = useAppApi();
  return useForwardMutation(
    domainId,
    ({ id, replaceRecords }: { id: string; replaceRecords?: boolean }) =>
      domainForwards.refresh(id, { replaceRecords }),
  );
}

export function useDeleteDomainForward(domainId: string) {
  const { domainForwards } = useAppApi();
  return useForwardMutation(domainId, (id: string) => domainForwards.delete(id));
}
