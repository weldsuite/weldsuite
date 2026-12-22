import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

vi.mock('./wizard', () => ({ PortNumberWizard: () => <p>porting wizard</p> }));
vi.mock('@/components/edition-unavailable-page', () => ({ EditionUnavailablePage: () => <p>not available</p> }));

import PortNumberPage from './page';

afterEach(cleanup);

describe('PortNumberPage', () => {
  it('shows no wizard while a port cannot be submitted', () => {
    render(<PortNumberPage />);
    expect(screen.getByText('not available')).toBeTruthy();
    expect(screen.queryByText('porting wizard')).toBeNull();
  });
});
