import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

const offered = vi.hoisted(() => ({ value: false }));
vi.mock('@/lib/telephony/porting', () => ({
  get NUMBER_PORTING_OFFERED() {
    return offered.value;
  },
}));
vi.mock('./wizard', () => ({ PortNumberWizard: () => <p>porting wizard</p> }));
vi.mock('@/components/edition-unavailable-page', () => ({ EditionUnavailablePage: () => <p>not available</p> }));

import PortNumberPage from './page';

afterEach(() => {
  cleanup();
  offered.value = false;
});

describe('PortNumberPage', () => {
  it('shows the wizard once porting is offered', () => {
    offered.value = true;
    render(<PortNumberPage />);
    expect(screen.getByText('porting wizard')).toBeTruthy();
  });

  it('shows no wizard while a port cannot be submitted', () => {
    render(<PortNumberPage />);
    expect(screen.getByText('not available')).toBeTruthy();
    expect(screen.queryByText('porting wizard')).toBeNull();
  });
});
