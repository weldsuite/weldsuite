import { describe, expect, it } from 'vitest';
import { createVpnApi } from './vpn';
import { RESPONSE, recordingApi } from './recording-api.test-helper';

describe('WeldVPN client', () => {
  it('reads and removes what is the person’s own', async () => {
    const { api, calls } = recordingApi();
    const vpn = createVpnApi(api);
    expect(await vpn.mine()).toBe(RESPONSE);
    await vpn.removeMyDevice('dev_1');
    expect(calls).toEqual([
      { method: 'GET', path: '/vpn/mine', body: undefined },
      { method: 'DELETE', path: '/vpn/mine/devices/dev_1', body: undefined },
    ]);
  });

  it('looks a waiting computer up, and lets it in as the person’s own or as a gateway', async () => {
    const { api, calls } = recordingApi();
    const vpn = createVpnApi(api);
    await vpn.waiting('LADR-YG7P');
    await vpn.approve('LADR-YG7P');
    await vpn.approveGateway('net_1', 'LADR-YG7P');
    expect(calls).toEqual([
      { method: 'GET', path: '/vpn/enrolments/LADR-YG7P', body: undefined },
      { method: 'POST', path: '/vpn/enrolments/LADR-YG7P/approve', body: {} },
      { method: 'POST', path: '/vpn/offices/net_1/gateways', body: { code: 'LADR-YG7P' } },
    ]);
  });

  it('manages offices and every device', async () => {
    const { api, calls } = recordingApi();
    const vpn = createVpnApi(api);
    const input = { name: 'Utrecht', addresses: '10.1.0.0/24', people: ['usr_1'] };
    await vpn.offices();
    await vpn.createOffice(input);
    await vpn.updateOffice('net_1', { name: 'West' });
    await vpn.removeOffice('net_1');
    await vpn.devices();
    await vpn.removeDevice('dev/1');
    expect(calls).toEqual([
      { method: 'GET', path: '/vpn/offices', body: undefined },
      { method: 'POST', path: '/vpn/offices', body: input },
      { method: 'PATCH', path: '/vpn/offices/net_1', body: { name: 'West' } },
      { method: 'DELETE', path: '/vpn/offices/net_1', body: undefined },
      { method: 'GET', path: '/vpn/devices', body: undefined },
      { method: 'DELETE', path: '/vpn/devices/dev%2F1', body: undefined },
    ]);
  });
});
