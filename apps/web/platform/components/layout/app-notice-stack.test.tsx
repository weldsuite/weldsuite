import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { setRuntimeConfig } from '@/lib/runtime-config';
import { AppNoticeStack } from './app-notice-stack';

// The partner and billing notices read their own queries; here they only need
// to land in the same stack.
vi.mock('@/components/partner/managed-workspace-banner', () => ({
  ManagedWorkspaceBanner: () => <p>Partner notice</p>,
}));
vi.mock('@/components/billing/payment-method-needed-banner', () => ({
  PaymentMethodNeededNotice: () => <p>Payment notice</p>,
}));

afterEach(() => {
  cleanup();
  setRuntimeConfig({});
});

describe('AppNoticeStack', () => {
  it('stacks the licence, partner and payment notices in one named region', () => {
    setRuntimeConfig({ licence: { state: 'expired', expiresAt: '2027-12-05T00:00:00Z' } });
    render(
      <I18nProvider initialLanguage="en">
        <AppNoticeStack />
      </I18nProvider>,
    );
    const region = screen.getByRole('region', { name: 'Notices' });
    expect(within(region).getByText('This WeldSuite install is read-only')).toBeTruthy();
    expect(within(region).getByText('Partner notice')).toBeTruthy();
    expect(within(region).getByText('Payment notice')).toBeTruthy();
  });

  it('has no licence notice for a community install', () => {
    setRuntimeConfig({ licence: { state: 'community' } });
    render(
      <I18nProvider initialLanguage="en">
        <AppNoticeStack />
      </I18nProvider>,
    );
    expect(screen.queryByTestId('install-licence-notice')).toBeNull();
  });
});
