import { useMemo } from 'react';
import { useQueries } from '@tanstack/react-query';
import { accountingKeys } from '@/hooks/queries/use-accounting-queries';
import { accountingApi } from '@/lib/api/domains/weldbooks';

/** The IBAN of each bill's supplier, for the suppliers read so far. It is on the contact; the cache shares it with the rest of WeldBooks. */
export function useSupplierIbans(bills: ReadonlyArray<{ contactId?: string | null }>): ReadonlyMap<string, string | null> {
  const contactIds = useMemo(() => [...new Set(bills.map((bill) => bill.contactId).filter((id): id is string => Boolean(id)))], [bills]);
  const contacts = useQueries({
    queries: contactIds.map((id) => ({
      queryKey: accountingKeys.customers.detail(id),
      queryFn: () => accountingApi.getCustomer(id),
      staleTime: 60_000,
    })),
  });
  return useMemo(() => {
    const map = new Map<string, string | null>();
    contactIds.forEach((id, index) => {
      const contact = contacts[index]?.data?.data;
      if (contact) map.set(id, contact.iban?.trim() || null);
    });
    return map;
  }, [contactIds, contacts]);
}
