/** WeldMail's phishing protection: the workspace's strictness, and "Report phishing". */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MailSecuritySettings } from '@weldsuite/app-api-client/schemas/mail-security';
import { useAppApi } from '@/lib/api/use-app-api';
import { mailKeys } from './mail-keys';

export function useMailSecuritySettings() {
  const { mailSecurity } = useAppApi();
  return useQuery({
    queryKey: mailKeys.security(),
    queryFn: async () => (await mailSecurity.settings()).data,
  });
}

export function useUpdateMailSecuritySettings() {
  const { mailSecurity } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (settings: MailSecuritySettings) => (await mailSecurity.updateSettings(settings)).data,
    onSuccess: (settings) => {
      qc.setQueryData(mailKeys.security(), settings);
    },
  });
}

/** Report one message: it moves to Spam, and its sender is blocked and marked for the whole workspace. */
export function useReportPhishing() {
  const { mailMessages } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (messageId: string) => (await mailMessages.reportPhishing(messageId)).data,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: mailKeys.all });
    },
  });
}
