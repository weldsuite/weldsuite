import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';
import type { RuntimeLicenceConfig } from '@weldsuite/app-api-client/schemas/runtime-config';
import { setRuntimeConfig } from '@/lib/runtime-config';
import { InstallLicenceNotice, formatLicenceDate, licenceNoticeFor } from './install-licence-notice';

function withLicence(licence: RuntimeLicenceConfig | undefined) {
  setRuntimeConfig(licence ? { licence } : {});
}

const notice = (language: 'en' | 'nl' = 'en') => (
  <I18nProvider initialLanguage={language}>
    <InstallLicenceNotice />
  </I18nProvider>
);

describe('licenceNoticeFor', () => {
  it('shows nothing without a licence block, for community, or with plenty of time left', () => {
    expect(licenceNoticeFor(undefined)).toBeNull();
    expect(licenceNoticeFor({ state: 'community' })).toBeNull();
    expect(licenceNoticeFor({ state: 'valid', daysLeft: 31 })).toBeNull();
    expect(licenceNoticeFor({ state: 'valid' })).toBeNull();
  });

  it('warns from 30 days before the expiry', () => {
    expect(licenceNoticeFor({ state: 'valid', daysLeft: 30 })).toMatchObject({ kind: 'expiring', daysLeft: 30 });
    expect(licenceNoticeFor({ state: 'valid', daysLeft: 0 })).toMatchObject({ kind: 'expiring', daysLeft: 0 });
  });

  it('knows grace and expired', () => {
    expect(licenceNoticeFor({ state: 'grace', daysLeft: 5 })?.kind).toBe('grace');
    expect(licenceNoticeFor({ state: 'expired' })?.kind).toBe('expired');
  });
});

describe('InstallLicenceNotice', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    setRuntimeConfig(null);
  });

  it('renders nothing for an absent block', () => {
    withLicence(undefined);
    const { container } = render(notice());
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing for community', () => {
    withLicence({ state: 'community' });
    render(notice());
    expect(screen.queryByTestId('install-licence-notice')).toBeNull();
  });

  it('renders nothing for a valid licence with more than 30 days left', () => {
    withLicence({ state: 'valid', daysLeft: 90, expiresAt: '2027-12-05T00:00:00Z' });
    render(notice());
    expect(screen.queryByTestId('install-licence-notice')).toBeNull();
  });

  it('warns that the licence expires in N days, and the warning can be dismissed for the session', async () => {
    withLicence({ state: 'valid', daysLeft: 12, expiresAt: '2027-12-05T00:00:00Z', readOnlyAt: '2028-01-04T00:00:00Z' });
    const { unmount } = render(notice());
    expect(screen.getByRole('alert')).toHaveTextContent('This WeldSuite licence expires in 12 days');
    expect(screen.getByRole('alert')).toHaveTextContent('Ask your administrator to renew it');

    await userEvent.click(screen.getByRole('button'));
    expect(screen.queryByTestId('install-licence-notice')).toBeNull();
    unmount();

    // Gone for the rest of the browser session, even after a remount.
    render(notice());
    expect(screen.queryByTestId('install-licence-notice')).toBeNull();
  });

  it('says today and tomorrow instead of 0 and 1 days', () => {
    withLicence({ state: 'valid', daysLeft: 0 });
    const { unmount } = render(notice());
    expect(screen.getByTestId('install-licence-notice')).toHaveTextContent('expires today');
    unmount();
    withLicence({ state: 'valid', daysLeft: 1 });
    render(notice());
    expect(screen.getByTestId('install-licence-notice')).toHaveTextContent('expires tomorrow');
  });

  it('in the grace period names both dates and can be dismissed', () => {
    withLicence({ state: 'grace', daysLeft: 20, expiresAt: '2027-12-05T00:00:00Z', readOnlyAt: '2028-01-04T00:00:00Z' });
    render(notice());
    const banner = screen.getByTestId('install-licence-notice');
    expect(banner).toHaveTextContent('expired on 5 December 2027');
    expect(banner).toHaveTextContent('until 4 January 2028');
    expect(banner).toHaveTextContent('every workspace becomes read-only');
    expect(screen.getByRole('button')).toBeInTheDocument();
  });

  it('when expired is an alert without a dismiss button', () => {
    withLicence({ state: 'expired', expiresAt: '2027-12-05T00:00:00Z', readOnlyAt: '2028-01-04T00:00:00Z' });
    render(notice());
    expect(screen.getByRole('alert')).toHaveTextContent('This WeldSuite install is read-only');
    expect(screen.getByRole('alert')).toHaveTextContent('5 December 2027');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('is not hidden by an earlier dismissal once the licence is expired', () => {
    window.sessionStorage.setItem('weldsuite:install-licence-dismissed', 'expired:2027-12-05T00:00:00Z');
    withLicence({ state: 'expired', expiresAt: '2027-12-05T00:00:00Z' });
    render(notice());
    expect(screen.getByTestId('install-licence-notice')).toBeInTheDocument();
  });

  it('writes the dates in the user language', () => {
    withLicence({ state: 'expired', expiresAt: '2027-12-05T00:00:00Z' });
    render(notice('nl'));
    expect(screen.getByTestId('install-licence-notice')).toHaveTextContent('5 december 2027');
  });
});

describe('formatLicenceDate', () => {
  it('formats in UTC and tolerates a missing or bad date', () => {
    expect(formatLicenceDate('2027-12-05T00:00:00Z', 'en')).toBe('5 December 2027');
    expect(formatLicenceDate(undefined, 'en')).toBe('');
    expect(formatLicenceDate('soon', 'en')).toBe('');
  });
});
