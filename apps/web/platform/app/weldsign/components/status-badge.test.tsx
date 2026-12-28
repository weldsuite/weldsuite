import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';

vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ t: en }) }));

import { EnvelopeStatusBadge } from './status-badge';

describe('EnvelopeStatusBadge', () => {
  it('shows every status in a soft colour', () => {
    for (const status of ['draft', 'sent', 'in_progress', 'completed', 'declined', 'voided', 'expired'] as const) {
      const { unmount } = render(<EnvelopeStatusBadge status={status} />);
      const badge = screen.getByText(en.weldsign.status[status]);
      expect(badge.className).not.toMatch(/(^| )bg-(primary|destructive)( |$)/);
      unmount();
    }
  });
});
