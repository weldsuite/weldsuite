import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { ApiError } from '@weldsuite/api-client';

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en }) };
});
const push = vi.hoisted(() => vi.fn());
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push }) }));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
const finish = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/queries/use-integration-queries', () => ({
  useProviderCallback: () => ({ mutateAsync: finish }),
}));

import { en } from '@weldsuite/i18n/locales/en';
import GoogleCalendarCallbackClient from './google-calendar/callback-client';
import OutlookCalendarCallbackClient from './outlook-calendar/callback-client';

const { googleCalendar, outlookCalendar } = en.settings.integrations;
const calendars = [
  { Callback: GoogleCalendarCallbackClient, provider: 'google_calendar', page: '/settings/integrations/google-calendar', copy: googleCalendar.callback },
  { Callback: OutlookCalendarCallbackClient, provider: 'microsoft_calendar', page: '/settings/integrations/outlook-calendar', copy: outlookCalendar.callback },
];

const returnWith = (search: string) => window.history.replaceState({}, '', `/${search}`);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  returnWith('');
  vi.restoreAllMocks();
});

describe.each(calendars)('the page $provider returns to', ({ Callback, provider, page, copy }) => {
  it('finishes the connection and goes back to the settings page', async () => {
    returnWith('?code=c1&state=s1');
    finish.mockResolvedValue({});
    render(<Callback />);
    expect(screen.getByText(copy.connecting)).toBeInTheDocument();
    await waitFor(() => expect(push).toHaveBeenCalledWith(page));
    expect(finish).toHaveBeenCalledExactlyOnceWith({
      provider,
      code: 'c1',
      state: 's1',
      redirectUri: `${window.location.origin}${page}/callback`,
    });
    expect(toast.success).toHaveBeenCalledWith(copy.success);
  });

  it('asks the server nothing when the sign-in was cancelled', () => {
    returnWith('?error=access_denied&state=s1');
    render(<Callback />);
    expect(toast.error).toHaveBeenCalledWith(copy.invalidCallback);
    expect(push).toHaveBeenCalledWith(page);
    expect(finish).not.toHaveBeenCalled();
  });

  it("says the server's reason when it refuses the connection", async () => {
    returnWith('?code=c1&state=old');
    const message = 'The sign-in took too long. Try again.';
    finish.mockRejectedValue(new ApiError(message, 400, { error: { code: 'BAD_REQUEST', message } }));
    render(<Callback />);
    await waitFor(() => expect(push).toHaveBeenCalledWith(page));
    expect(toast.error).toHaveBeenCalledWith(message);
    expect(toast.success).not.toHaveBeenCalled();
  });
});
