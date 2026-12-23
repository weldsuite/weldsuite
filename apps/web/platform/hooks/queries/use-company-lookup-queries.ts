/**
 * The "new company" form's register lookups (`/api/companies/lookup/*`):
 * KvK search and details for Dutch companies, and VIES for EU VAT numbers.
 */

import { useCallback } from 'react';
import { useQuery } from '@tanstack/react-query';
import { buildQueryString } from '@weldsuite/api-client';
import {
  companyRegisterDetailsSchema,
  kvkSearchSchema,
  vatCheckSchema,
  type CompanyRegisterDetails,
  type KvkSearch,
  type VatCheck,
} from '@weldsuite/app-api-client/schemas/company-lookup';
import { useAppApiClient } from '@/lib/api/use-app-api';

interface DataEnvelope<T> {
  data: T;
}

export const companyLookupKeys = {
  kvkAvailable: ['company-lookup', 'kvk-available'] as const,
};

/**
 * Whether this install searches KvK. An empty search costs nothing and calls
 * no register; it only says whether a KvK key is set up.
 */
export function useKvkAvailable(): boolean {
  const { getClient } = useAppApiClient();
  const { data } = useQuery({
    queryKey: companyLookupKeys.kvkAvailable,
    queryFn: async () => {
      const client = await getClient();
      const res = await client.get<DataEnvelope<KvkSearch>>('/companies/lookup/kvk?q=');
      return kvkSearchSchema.parse(res.data).available;
    },
    staleTime: Infinity,
    retry: false,
  });
  return data ?? false;
}

/** The three lookups, as plain async functions for a search-as-you-type field. */
export function useCompanyLookup() {
  const { getClient } = useAppApiClient();

  const searchKvk = useCallback(
    async (q: string): Promise<KvkSearch> => {
      const client = await getClient();
      const res = await client.get<DataEnvelope<KvkSearch>>(
        `/companies/lookup/kvk${buildQueryString({ q })}`,
      );
      return kvkSearchSchema.parse(res.data);
    },
    [getClient],
  );

  const kvkDetails = useCallback(
    async (kvkNumber: string, branchNumber?: string | null): Promise<CompanyRegisterDetails> => {
      const client = await getClient();
      const query = branchNumber ? buildQueryString({ branch: branchNumber }) : '';
      const res = await client.get<DataEnvelope<CompanyRegisterDetails>>(
        `/companies/lookup/kvk/${encodeURIComponent(kvkNumber)}${query}`,
      );
      return companyRegisterDetailsSchema.parse(res.data);
    },
    [getClient],
  );

  const checkVat = useCallback(
    async (number: string): Promise<VatCheck> => {
      const client = await getClient();
      const res = await client.get<DataEnvelope<VatCheck>>(
        `/companies/lookup/vat${buildQueryString({ number })}`,
      );
      return vatCheckSchema.parse(res.data);
    },
    [getClient],
  );

  return { searchKvk, kvkDetails, checkVat };
}
