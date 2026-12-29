/**
 * App-API mail-follow-ups domain client: the caller's own reminders.
 */

import type { ClientApi, DataResponse } from '../types';
import { buildQueryString } from '../types';
import type { CreateMailFollowUpInput } from '../schemas/mail-follow-ups';

export interface MailFollowUp {
  id: string;
  accountId: string;
  messageId: string;
  threadKey: string;
  userId: string;
  remindAt: string;
  firedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export function createMailFollowUpsApi(api: ClientApi) {
  return {
    /** The open reminder on a thread, or null. */
    ofThread(accountId: string, threadId: string): Promise<DataResponse<MailFollowUp | null>> {
      return api.get<DataResponse<MailFollowUp | null>>(
        `/mail-follow-ups${buildQueryString({ accountId, threadId })}`,
      );
    },

    /** Sets the reminder, or moves the one the thread already has. */
    create(data: CreateMailFollowUpInput): Promise<DataResponse<MailFollowUp>> {
      return api.post<DataResponse<MailFollowUp>>('/mail-follow-ups', data);
    },

    cancel(id: string): Promise<void> {
      return api.delete<void>(`/mail-follow-ups/${id}`);
    },
  };
}
