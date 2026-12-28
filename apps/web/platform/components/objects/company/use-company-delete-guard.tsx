/**
 * Warns before deleting companies that still have open deals (TASK-1040).
 *
 * Deleting a company leaves its deals on the pipeline board without a
 * company, so the user should know before it happens. `confirmDelete` asks
 * about one company ("This company has N open deals...") and resolves with the
 * user's choice; render `dialog` once next to the delete trigger.
 * `describeBulkDelete` gives the sentence a grid adds to its own confirmation.
 *
 * The open-deal count comes from `GET /opportunities?customerIds=…&status=open`,
 * so it covers the deals the current user may see (owner-scoped unless they
 * hold `opportunities:scope:all`). A failed lookup never blocks the delete.
 */

import { useCallback, useRef, useState, type ReactNode } from 'react';
import { useTranslations } from '@weldsuite/i18n/client';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { useAppApiClient } from '@/lib/api/use-app-api';

const ID_CHUNK = 50;

interface OpenDealsPage {
  data?: Array<{ customerId?: string | null }>;
  pagination?: { totalCount?: number };
}

interface OpenDeals {
  companyIds: Set<string>;
  deals: number;
}

/** How many companies the bulk confirmation names before "and N more". */
const NAMED_COMPANIES = 5;

export function useCompanyDeleteGuard(): {
  confirmDelete: (companyId: string) => Promise<boolean>;
  /** Names the companies with open deals; null when there are none or the lookup fails. */
  describeBulkDelete: (companyIds: string[], nameOf: (id: string) => string | undefined) => Promise<string | null>;
  dialog: ReactNode;
} {
  const st = useTranslations();
  const { getClient } = useAppApiClient();
  const [pending, setPending] = useState<{ deals: number } | null>(null);
  const resolveRef = useRef<((ok: boolean) => void) | null>(null);

  const findOpenDeals = useCallback(
    async (companyIds: string[]): Promise<OpenDeals> => {
      const client = await getClient();
      const withDeals = new Set<string>();
      let deals = 0;
      for (let i = 0; i < companyIds.length; i += ID_CHUNK) {
        const chunk = companyIds.slice(i, i + ID_CHUNK);
        const res = await client.get<OpenDealsPage>(
          `/opportunities?customerIds=${encodeURIComponent(chunk.join(','))}&status=open&limit=100`,
        );
        deals += res.pagination?.totalCount ?? res.data?.length ?? 0;
        for (const deal of res.data ?? []) {
          if (deal.customerId) withDeals.add(deal.customerId);
        }
      }
      return { companyIds: withDeals, deals };
    },
    [getClient],
  );

  const confirmDelete = useCallback(
    async (companyId: string): Promise<boolean> => {
      let deals = 0;
      try {
        deals = (await findOpenDeals([companyId])).deals;
      } catch (error) {
        console.error('[Companies] open-deal lookup failed:', error);
      }
      return new Promise<boolean>((resolve) => {
        resolveRef.current = resolve;
        setPending({ deals });
      });
    },
    [findOpenDeals],
  );

  const describeBulkDelete = useCallback(
    async (companyIds: string[], nameOf: (id: string) => string | undefined): Promise<string | null> => {
      try {
        const found = await findOpenDeals(companyIds);
        if (found.deals === 0) return null;
        const names = [...found.companyIds].map(nameOf).filter((name): name is string => !!name);
        const more = names.length - NAMED_COMPANIES;
        const listed = names.slice(0, NAMED_COMPANIES).join(', ');
        return st('sweep.entities.companyDeleteBulkOpenDeals', {
          deals: found.deals,
          names: more > 0 ? st('sweep.entities.namesAndMore', { names: listed, count: more }) : listed,
        });
      } catch (error) {
        console.error('[Companies] open-deal lookup failed:', error);
        return null;
      }
    },
    [findOpenDeals, st],
  );

  const settle = useCallback((ok: boolean) => {
    resolveRef.current?.(ok);
    resolveRef.current = null;
    setPending(null);
  }, []);

  let description: string;
  if (pending?.deals === 0) {
    description = st('sweep.entities.companyDeleteDescription');
  } else if (pending?.deals === 1) {
    description = st('sweep.entities.companyDeleteOpenDealsOne');
  } else {
    description = st('sweep.entities.companyDeleteOpenDealsOther', { count: pending?.deals ?? 0 });
  }

  const dialog = (
    <ConfirmDialog
      open={pending !== null}
      onOpenChange={(open) => {
        if (!open) settle(false);
      }}
      title={st('sweep.entities.companyDeleteConfirm')}
      description={description}
      variant="destructive"
      confirmLabel={st('sweep.entities.delete')}
      cancelLabel={st('common.actions.cancel')}
      onConfirm={() => settle(true)}
    />
  );

  return { confirmDelete, describeBulkDelete, dialog };
}
