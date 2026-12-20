/**
 * The helpdesk's business hours, `/api/helpdesk-settings/business-hours`
 * (desk module): the calendar an SLA policy on "Helpdesk business hours"
 * counts on. `null` until hours are saved, which the SLA engine reads as
 * around the clock.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { SlaBusinessHours } from '@weldsuite/core-api-client/schemas/slas';
import { useAppApiClient } from '@/lib/api/use-app-api';

export const deskBusinessHoursKeys = {
  all: ['desk', 'business-hours'] as const,
};

export function useDeskBusinessHours() {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: deskBusinessHoursKeys.all,
    queryFn: async () => {
      const client = await getClient();
      const res = await client.get<{ data: SlaBusinessHours | null }>('/helpdesk-settings/business-hours');
      return res.data;
    },
  });
}

export function useSaveDeskBusinessHours() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (hours: SlaBusinessHours) => {
      const client = await getClient();
      const res = await client.put<{ data: SlaBusinessHours }>('/helpdesk-settings/business-hours', hours);
      return res.data;
    },
    onSuccess: (saved) => {
      qc.setQueryData(deskBusinessHoursKeys.all, saved);
    },
  });
}
