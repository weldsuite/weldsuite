import { afterEach, describe, expect, it, vi } from 'vitest';
import { setRuntimeConfig } from '@/lib/runtime-config';
import { buildBookingPageUrl, getBookingPortalUrl } from './booking-portal-url';

afterEach(() => {
  vi.unstubAllEnvs();
  setRuntimeConfig(null);
});

describe('getBookingPortalUrl / buildBookingPageUrl', () => {
  it('uses VITE_BOOKING_PORTAL_URL when set, without trailing slashes', () => {
    vi.stubEnv('VITE_BOOKING_PORTAL_URL', 'http://localhost:3019//');
    expect(getBookingPortalUrl()).toBe('http://localhost:3019');
    expect(buildBookingPageUrl('acme', 'intro-call')).toBe('http://localhost:3019/acme/intro-call');
  });

  it('has no link when the install names no portal, never one from the SPA origin', () => {
    vi.stubEnv('VITE_BOOKING_PORTAL_URL', '  ');
    setRuntimeConfig({ backend: 'rust', edition: 'eu' });
    expect(getBookingPortalUrl()).toBeNull();
    expect(buildBookingPageUrl('acme', 'intro-call')).toBeNull();
  });

  it('uses the portal its /config.json names', () => {
    vi.stubEnv('VITE_BOOKING_PORTAL_URL', '');
    setRuntimeConfig({ backend: 'rust', env: { VITE_BOOKING_PORTAL_URL: 'https://book.example.eu' } });
    expect(buildBookingPageUrl('acme', 'intro-call')).toBe('https://book.example.eu/acme/intro-call');
  });
});
