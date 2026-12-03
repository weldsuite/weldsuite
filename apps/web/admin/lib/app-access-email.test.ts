import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WELDREACH_DEFAULT_LIMITS } from '@weldsuite/app-api-client/schemas/reach';

vi.mock('@tanstack/react-start/server-only', () => ({}));

const sendSystemEmail = vi.fn();
vi.mock('@weldsuite/emails', () => ({ sendSystemEmail: (...args: unknown[]) => sendSystemEmail(...args) }));

const systemEmailTransport = vi.fn();
vi.mock('@/lib/server/email-transport', () => ({ systemEmailTransport: () => systemEmailTransport() }));

import { platformUrl, sendAccessApprovedEmail, sendAccessRejectedEmail } from './app-access-email';

const LIMITS = { ...WELDREACH_DEFAULT_LIMITS };
const TRANSPORT = { send: vi.fn() };

beforeEach(() => {
  sendSystemEmail.mockReset().mockResolvedValue(undefined);
  systemEmailTransport.mockReset().mockReturnValue(TRANSPORT);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('platformUrl', () => {
  it("is the hosted EU install's platform when PLATFORM_APP_URL is unset or blank", () => {
    vi.stubEnv('PLATFORM_APP_URL', '');
    expect(platformUrl()).toBe('https://app.weldsuite.eu');
    vi.stubEnv('PLATFORM_APP_URL', '   ');
    expect(platformUrl()).toBe('https://app.weldsuite.eu');
  });

  it('is PLATFORM_APP_URL, trimmed and without trailing slashes', () => {
    vi.stubEnv('PLATFORM_APP_URL', ' https://app.example.test/// ');
    expect(platformUrl()).toBe('https://app.example.test');
  });
});

describe('sendAccessApprovedEmail', () => {
  it('links to WeldReach on the platform', async () => {
    vi.stubEnv('PLATFORM_APP_URL', '');
    const outcome = await sendAccessApprovedEmail({
      to: 'requester@example.com',
      recipientName: 'Sam',
      workspaceName: 'Acme',
      limits: LIMITS,
    });

    expect(outcome).toBe('sent');
    expect(sendSystemEmail).toHaveBeenCalledWith(
      TRANSPORT,
      expect.objectContaining({
        template: 'reach.access-approved',
        to: 'requester@example.com',
        props: expect.objectContaining({
          url: 'https://app.weldsuite.eu/weldreach',
          limits: {
            maxDomains: LIMITS.maxDomains,
            maxMailboxes: LIMITS.maxMailboxes,
            maxDailySends: LIMITS.maxDailySends,
          },
        }),
      }),
    );
  });

  it('is skipped without a recipient or a transport, and failed when sending throws', async () => {
    const params = { to: 'requester@example.com', recipientName: null, workspaceName: 'Acme', limits: LIMITS };
    expect(await sendAccessApprovedEmail({ ...params, to: null })).toBe('skipped');

    systemEmailTransport.mockReturnValueOnce(undefined);
    expect(await sendAccessApprovedEmail(params)).toBe('skipped');

    sendSystemEmail.mockRejectedValueOnce(new Error('relay down'));
    expect(await sendAccessApprovedEmail(params)).toBe('failed');
  });
});

describe('sendAccessRejectedEmail', () => {
  it("links to WeldReach's App Store page and passes the reason", async () => {
    vi.stubEnv('PLATFORM_APP_URL', 'https://app.example.test/');
    const outcome = await sendAccessRejectedEmail({
      to: 'requester@example.com',
      recipientName: null,
      workspaceName: 'Acme',
      reason: 'Not a fit',
    });

    expect(outcome).toBe('sent');
    expect(sendSystemEmail).toHaveBeenCalledWith(
      TRANSPORT,
      expect.objectContaining({
        template: 'reach.access-rejected',
        props: expect.objectContaining({ reason: 'Not a fit', url: 'https://app.example.test/appstore/weldreach' }),
      }),
    );
  });

  it('is skipped without a recipient or a transport, and failed when sending throws', async () => {
    const params = { to: 'requester@example.com', recipientName: null, workspaceName: 'Acme', reason: 'No' };
    expect(await sendAccessRejectedEmail({ ...params, to: null })).toBe('skipped');

    systemEmailTransport.mockReturnValueOnce(undefined);
    expect(await sendAccessRejectedEmail(params)).toBe('skipped');

    sendSystemEmail.mockRejectedValueOnce(new Error('relay down'));
    expect(await sendAccessRejectedEmail(params)).toBe('failed');
  });
});
