import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';

vi.mock('@/lib/router', () => ({
  Link: ({ href, children, ...rest }: { href: string; children?: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { renderWithProviders } from '@/app/weldbooks/banking/feeds/test-support';
import PrivacySettingsPage from './page';

const ts = en.settings.privacy;

describe('PrivacySettingsPage', () => {
  it('leads Delete my account to Settings → Security, where the account is deleted', () => {
    renderWithProviders(<PrivacySettingsPage />);

    expect(screen.getByRole('link', { name: ts.deleteAccount })).toHaveAttribute('href', '/settings/security');
  });

  it('leads Download my data to the data export', () => {
    renderWithProviders(<PrivacySettingsPage />);

    expect(screen.getByRole('link', { name: ts.downloadData })).toHaveAttribute('href', '/settings/export');
  });
});
