import { describe, expect, it } from 'vitest';
import { VPN_CODE_PATTERN, isOfficeRange } from '@weldsuite/app-api-client/schemas/vpn';
import { formatVpnCode } from './code';

describe('a WeldVPN code', () => {
  it('reads the same however it is typed', () => {
    for (const typed of ['ladr-yg7p', 'LADRYG7P', ' ladr yg7p ', 'LADR-YG7P-extra']) expect(formatVpnCode(typed)).toBe('LADR-YG7P');
    expect(formatVpnCode('lad')).toBe('LAD');
  });

  it('is complete with eight of the letters and numbers the server uses', () => {
    const complete = new RegExp(`^${VPN_CODE_PATTERN}$`);
    expect(complete.test('LADR-YG7P')).toBe(true);
    for (const code of ['LADR', 'LADR-YG7', 'LADO-YG7P', 'LAD1-YG7P']) expect(complete.test(code), code).toBe(false);
  });
});

describe('an office range', () => {
  it('is private and between /16 and /30, as the server asks', () => {
    for (const range of ['192.168.1.0/24', ' 10.0.0.0/16 ', '172.16.4.0/22', '192.168.1.44/30']) expect(isOfficeRange(range), range).toBe(true);
    for (const range of ['0.0.0.0/0', '8.8.8.0/24', '10.0.0.0/8', '172.32.0.0/16', '192.168.1.0', '192.168.1/24', '192.168.1.0/31', '192.168.1.300/24', '10.0.0.0.0/24', '']) expect(isOfficeRange(range), range).toBe(false);
  });
});
