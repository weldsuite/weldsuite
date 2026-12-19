import { describe, expect, it } from 'vitest';
import { ApiError, NetworkError } from '@weldsuite/api-client';
import { connectErrorMessage } from './connect-error';

const FALLBACK = 'Failed to start connection. Please try again.';

function refusal(status: number, code: string, message: string): ApiError {
  return new ApiError(message, status, { error: { code, message } });
}

describe('connectErrorMessage', () => {
  it("shows why a service outside the EU can't be connected", () => {
    const message =
      'Google is outside the EU and is switched off for this workspace. A workspace admin can switch it on under Services outside the EU in Settings.';
    expect(connectErrorMessage(refusal(403, 'OUTSIDE_EU_SERVICE_OFF', message), FALLBACK)).toBe(message);
  });

  it('shows that the install has no OAuth client for the provider', () => {
    expect(
      connectErrorMessage(refusal(503, 'SERVICE_UNAVAILABLE', 'OAuth not configured for google_calendar'), FALLBACK),
    ).toBe('OAuth not configured for google_calendar');
    expect(
      connectErrorMessage(refusal(400, 'BAD_REQUEST', 'Provider google_calendar is not configured'), FALLBACK),
    ).toBe('Provider google_calendar is not configured');
  });

  it('keeps the generic message for a bare server error', () => {
    expect(connectErrorMessage(refusal(500, 'INTERNAL_ERROR', 'Internal server error'), FALLBACK)).toBe(FALLBACK);
  });

  it('keeps the generic message without an error code, a message or a response', () => {
    expect(connectErrorMessage(new ApiError('Request failed with status 502', 502, '<html>'), FALLBACK)).toBe(FALLBACK);
    expect(connectErrorMessage(refusal(400, 'BAD_REQUEST', '  '), FALLBACK)).toBe(FALLBACK);
    expect(connectErrorMessage(new NetworkError('Failed to fetch'), FALLBACK)).toBe(FALLBACK);
    expect(connectErrorMessage(new Error('boom'), FALLBACK)).toBe(FALLBACK);
    expect(connectErrorMessage(undefined, FALLBACK)).toBe(FALLBACK);
  });
});
