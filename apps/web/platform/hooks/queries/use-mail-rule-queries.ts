/**
 * Mail rule query + mutation hooks (`/api/mail-rules`), a mailbox's filters.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CreateMailRuleInput,
  UpdateMailRuleInput,
} from '@weldsuite/app-api-client/schemas/mail-rules';
import { useAppApi } from '@/lib/api/use-app-api';
import { mailKeys } from '@/hooks/queries/mail-keys';

export const mailRuleKeys = {
  all: () => [...mailKeys.all, 'rules'] as const,
  list: (accountId?: string) => [...mailKeys.all, 'rules', accountId] as const,
};

export function useMailRules(accountId?: string) {
  const { mailRules } = useAppApi();
  return useQuery({
    queryKey: mailRuleKeys.list(accountId),
    queryFn: () => mailRules.list({ accountId }),
    enabled: !!accountId,
  });
}

/** Creates the rule, or updates the one with `id`. */
export function useSaveMailRule() {
  const { mailRules } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { id?: string; data: CreateMailRuleInput }) => {
      if (!vars.id) return mailRules.create(vars.data);
      // A rule never moves to another mailbox.
      const { name, matchType, conditions, actions, stopProcessing } = vars.data;
      const data: UpdateMailRuleInput = { name, matchType, conditions, actions, stopProcessing };
      return mailRules.update(vars.id, data);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: mailRuleKeys.all() });
    },
  });
}

export function useToggleMailRule() {
  const { mailRules } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => mailRules.toggle(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: mailRuleKeys.all() });
    },
  });
}

export function useDeleteMailRule() {
  const { mailRules } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => mailRules.delete(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: mailRuleKeys.all() });
    },
  });
}
