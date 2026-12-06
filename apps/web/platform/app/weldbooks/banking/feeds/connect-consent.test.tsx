import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { ConnectConsent } from './connect-bank-dialog';
import { renderWithProviders } from './test-support';

describe('ConnectConsent', () => {
  it('names the provider and links our privacy policy, opening in a new tab', () => {
    renderWithProviders(<ConnectConsent providerId="ponto" />);

    expect(
      screen.getByText(/By continuing, you agree that WeldSuite and Ponto access your bank account and transaction data/),
    ).toBeInTheDocument();
    const weldsuite = screen.getByRole('link', { name: 'WeldSuite Privacy Policy' });
    expect(weldsuite).toHaveAttribute('href', 'https://www.weldsuite.eu/privacy');
    expect(weldsuite).toHaveAttribute('target', '_blank');
    expect(weldsuite).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getAllByRole('link')).toHaveLength(1);
  });
});
