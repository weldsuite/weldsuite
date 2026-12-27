/**
 * Domain forwards API factory (app-api).
 */

import type { ClientApi, DataResponse } from '../types';
import type {
  CreateDomainForwardInput,
  DomainForward,
  UpdateDomainForwardInput,
} from '../schemas/domain-forwards';

export function createDomainForwardsApi(api: ClientApi) {
  return {
    /** Whether this install forwards domains. */
    config(): Promise<DataResponse<{ available: boolean }>> {
      return api.get<DataResponse<{ available: boolean }>>('/domain-forwards/config');
    },
    list(domainId: string): Promise<DataResponse<DomainForward[]>> {
      return api.get<DataResponse<DomainForward[]>>(`/domain-forwards?domainId=${encodeURIComponent(domainId)}`);
    },
    create(input: CreateDomainForwardInput): Promise<DataResponse<DomainForward>> {
      return api.post<DataResponse<DomainForward>>('/domain-forwards', input);
    },
    update(id: string, input: UpdateDomainForwardInput): Promise<DataResponse<DomainForward>> {
      return api.patch<DataResponse<DomainForward>>(`/domain-forwards/${id}`, input);
    },
    /** Puts the DNS records right and checks where the forward stands. */
    refresh(id: string, input: { replaceRecords?: boolean } = {}): Promise<DataResponse<DomainForward>> {
      return api.post<DataResponse<DomainForward>>(`/domain-forwards/${id}/refresh`, input);
    },
    delete(id: string): Promise<void> {
      return api.delete<void>(`/domain-forwards/${id}`);
    },
  };
}
