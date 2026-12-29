/** WeldVPN domain client: `/api/vpn` (rust/modules/vpn). */

import type { ClientApi, DataResponse } from '../types';
import type { CreateVpnOfficeInput, ManagedVpnOffice, MyVpn, UpdateVpnOfficeInput, VpnDevice } from '../schemas/vpn';

const base = '/vpn';

/** The computer a code belongs to. */
type Waiting = DataResponse<{ name: string }>;

export function createVpnApi(api: ClientApi) {
  const office = (id: string) => `${base}/offices/${encodeURIComponent(id)}`;
  const enrolment = (code: string) => `${base}/enrolments/${encodeURIComponent(code)}`;
  return {
    mine(): Promise<DataResponse<MyVpn>> {
      return api.get(`${base}/mine`);
    },
    removeMyDevice(id: string): Promise<void> {
      return api.delete(`${base}/mine/devices/${encodeURIComponent(id)}`);
    },
    /** The computer that shows `code` and waits to be confirmed. */
    waiting(code: string): Promise<Waiting> {
      return api.get(enrolment(code));
    },
    /** Lets it in as the caller's own. */
    approve(code: string): Promise<Waiting> {
      return api.post(`${enrolment(code)}/approve`, {});
    },
    /** Lets it in as a gateway of an office. */
    approveGateway(officeId: string, code: string): Promise<Waiting> {
      return api.post(`${office(officeId)}/gateways`, { code });
    },
    offices(): Promise<DataResponse<ManagedVpnOffice[]>> {
      return api.get(`${base}/offices`);
    },
    createOffice(input: CreateVpnOfficeInput): Promise<DataResponse<ManagedVpnOffice>> {
      return api.post(`${base}/offices`, input);
    },
    updateOffice(id: string, input: UpdateVpnOfficeInput): Promise<DataResponse<ManagedVpnOffice>> {
      return api.patch(office(id), input);
    },
    /** Removes the office with its gateways. */
    removeOffice(id: string): Promise<void> {
      return api.delete(office(id));
    },
    devices(): Promise<DataResponse<VpnDevice[]>> {
      return api.get(`${base}/devices`);
    },
    removeDevice(id: string): Promise<void> {
      return api.delete(`${base}/devices/${encodeURIComponent(id)}`);
    },
  };
}
