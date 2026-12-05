import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { FloatingNoticeStack } from './floating-notice-stack';

afterEach(cleanup);

describe('FloatingNoticeStack', () => {
  it('is a named region holding its notices', () => {
    render(
      <FloatingNoticeStack label="Notices" className="bottom-8">
        <p>Your licence expires soon.</p>
        <p>Add a payment method.</p>
      </FloatingNoticeStack>,
    );
    const region = screen.getByRole('region', { name: 'Notices' });
    expect(region.textContent).toContain('Your licence expires soon.');
    expect(region.textContent).toContain('Add a payment method.');
    expect(region.className).toContain('bottom-8');
    expect(region.className).toContain('empty:hidden');
  });

  it('renders no notices when every child renders nothing', () => {
    render(<FloatingNoticeStack label="Notices">{null}</FloatingNoticeStack>);
    expect(screen.getByRole('region', { name: 'Notices' }).childElementCount).toBe(0);
  });
});
