/** WeldMeet settings domain client: `/api/meeting-settings`. */

import type { ClientApi, DataResponse } from '../types';
import type { MeetingSettings, UpdateMeetingSettingsInput } from '../schemas/meeting-settings';

export function createMeetingSettingsApi(api: ClientApi) {
  return {
    get(): Promise<DataResponse<MeetingSettings>> {
      return api.get<DataResponse<MeetingSettings>>('/meeting-settings');
    },

    /** Replaces the list (`settings:manage`); the answer is the stored settings. */
    update(input: UpdateMeetingSettingsInput): Promise<DataResponse<MeetingSettings>> {
      return api.put<DataResponse<MeetingSettings>>('/meeting-settings', input);
    },
  };
}

export type MeetingSettingsApi = ReturnType<typeof createMeetingSettingsApi>;
