import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@weldsuite/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@weldsuite/i18n')>()),
  getLocale: () => 'nl',
}));

import { TimeAgo } from './shared';

afterEach(() => vi.useRealTimers());

describe('TimeAgo', () => {
  it('speaks the language chosen in WeldSuite, not that of the browser', () => {
    vi.useFakeTimers({ now: new Date('2026-06-10T12:00:00Z') });
    render(<TimeAgo value="2026-06-07T12:00:00Z" />);
    expect(screen.getByText('3 dagen geleden')).toBeInTheDocument();
  });
});
