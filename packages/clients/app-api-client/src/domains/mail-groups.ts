/**
 * App-API mail-groups domain client — flat `/api/mail-groups/*`.
 */

import type { ClientApi, DataResponse } from '../types';
import { buildQueryString } from '../types';
import type {
  CreateMailGroupInput,
  UpdateMailGroupInput,
  ListMailGroupsQuery,
} from '../schemas/mail-groups';

export interface MailGroupRow {
  id: string;
  name: string;
  email: string;
  description: string | null;
  memberAccountIds: string[];
  allowSendAs: boolean;
  isActive: boolean;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export function createMailGroupsApi(api: ClientApi) {
  return {
    /** Live groups ordered by name; not paginated. */
    list(params: Partial<ListMailGroupsQuery> = {}): Promise<DataResponse<MailGroupRow[]>> {
      return api.get<DataResponse<MailGroupRow[]>>(
        `/mail-groups${buildQueryString(params as Record<string, unknown>)}`,
      );
    },

    get(id: string): Promise<DataResponse<MailGroupRow>> {
      return api.get<DataResponse<MailGroupRow>>(`/mail-groups/${id}`);
    },

    create(data: CreateMailGroupInput): Promise<DataResponse<MailGroupRow>> {
      return api.post<DataResponse<MailGroupRow>>('/mail-groups', data);
    },

    update(id: string, data: UpdateMailGroupInput): Promise<DataResponse<MailGroupRow>> {
      return api.patch<DataResponse<MailGroupRow>>(`/mail-groups/${id}`, data);
    },

    delete(id: string): Promise<void> {
      return api.delete<void>(`/mail-groups/${id}`);
    },
  };
}
