import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { ErrorBanner } from './error-banner';

afterEach(cleanup);

describe('ErrorBanner', () => {
  it('offers a retry when there is something to retry', async () => {
    const onRetry = vi.fn();
    render(<ErrorBanner error="Could not load" onRetry={onRetry} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('has no button without one', () => {
    render(<ErrorBanner error="Could not load" />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
