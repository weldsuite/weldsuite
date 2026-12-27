/** WeldMeet workspace settings (`/api/meeting-settings`): the words blocked in guest names. */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAppApi } from '@/lib/api/use-app-api';
import type { UpdateMeetingSettingsInput } from '@weldsuite/app-api-client/schemas/meeting-settings';

export const meetingSettingsKeys = {
  all: ['meeting-settings'] as const,
};

export function useMeetingSettings() {
  const { meetingSettings } = useAppApi();
  return useQuery({
    queryKey: meetingSettingsKeys.all,
    queryFn: () => meetingSettings.get(),
    select: (res) => res.data,
  });
}

/** Replaces the list; the answer is the stored settings. */
export function useUpdateMeetingSettings() {
  const { meetingSettings } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateMeetingSettingsInput) => meetingSettings.update(input),
    onSuccess: (res) => {
      qc.setQueryData(meetingSettingsKeys.all, res);
    },
  });
}
