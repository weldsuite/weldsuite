/** The WeldCRM Inbox's domain client: `/api/crm-signals` (Rust backend). */

import type { ClientApi, DataResponse, ListResponse } from '../types';
import type { CrmSignal, CrmSignalAction, ListCrmSignalsQuery } from '../schemas/crm-signals';

export function createCrmSignalsApi(api: ClientApi) {
  const step = (id: string, name: string, body?: unknown) =>
    api.post<DataResponse<CrmSignal>>(`/crm-signals/${encodeURIComponent(id)}/${name}`, body);

  return {
    list(query: ListCrmSignalsQuery = {}): Promise<ListResponse<CrmSignal>> {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined) params.set(key, String(value));
      }
      const search = params.toString();
      return api.get<ListResponse<CrmSignal>>(search ? `/crm-signals?${search}` : '/crm-signals');
    },

    /** How many signals are open: the sidebar's badge. */
    count(): Promise<DataResponse<{ open: number }>> {
      return api.get<DataResponse<{ open: number }>>('/crm-signals/count');
    },

    /** Records what the member did; 409 when a colleague was first. */
    act(id: string, action: CrmSignalAction) {
      return step(id, 'act', { action });
    },

    dismiss(id: string) {
      return step(id, 'dismiss');
    },

    /** Hides it until an ISO time, at most 90 days away. */
    snooze(id: string, until: string) {
      return step(id, 'snooze', { until });
    },

    /** No more usage signals about this person; `reopen` takes it back. */
    mute(id: string) {
      return step(id, 'mute');
    },

    /** Puts a handled or snoozed signal back. */
    reopen(id: string) {
      return step(id, 'reopen');
    },
  };
}

export type CrmSignalsApi = ReturnType<typeof createCrmSignalsApi>;
