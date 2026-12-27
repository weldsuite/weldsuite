/** App-API mail-security domain client: the workspace's phishing protection. */

import type { ClientApi, DataResponse } from '../types';
import type { MailSecuritySettings } from '../schemas/mail-security';

export function createMailSecurityApi(api: ClientApi) {
  return {
    settings(): Promise<DataResponse<MailSecuritySettings>> {
      return api.get<DataResponse<MailSecuritySettings>>('/mail-security/settings');
    },

    /** Admins and owners only. */
    updateSettings(data: MailSecuritySettings): Promise<DataResponse<MailSecuritySettings>> {
      return api.patch<DataResponse<MailSecuritySettings>>('/mail-security/settings', data);
    },
  };
}
