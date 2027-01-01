import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { usePermissions } from '@weldsuite/permissions/react';
import { useAddCompanyToCrm } from '@/components/objects/company/use-company-data';
import { useAddPersonToCrm } from '@/components/objects/person/use-person-data';
import { accountingKeys } from '@/hooks/queries/use-accounting-queries';
import { useI18n } from '@/lib/i18n/provider';

/**
 * "Add to WeldCRM" on a WeldBooks contact. A contact made in WeldBooks stays
 * out of WeldCRM until someone adds it here. `add` is null for a member who
 * may not change companies or people.
 */
export function useAddContactToCrm(record: { type: 'company' | 'person'; id: string } | null) {
  const { t } = useI18n();
  const tc = t.accounting.contacts;
  const qc = useQueryClient();
  const { can } = usePermissions();
  const company = useAddCompanyToCrm();
  const person = useAddPersonToCrm();
  const mutation = record?.type === 'person' ? person : company;
  const allowed = can(record?.type === 'person' ? 'people:update' : 'companies:update');

  const add =
    record && allowed
      ? () =>
          mutation.mutate(record.id, {
            onSuccess: () => {
              void qc.invalidateQueries({ queryKey: accountingKeys.customers.all });
              toast.success(tc.addedToCrm);
            },
            onError: () => toast.error(tc.addToCrmFailed),
          })
      : null;
  return { add, isPending: mutation.isPending };
}
