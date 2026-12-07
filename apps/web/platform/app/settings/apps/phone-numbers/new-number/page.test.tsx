import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ state: { data: undefined as boolean | undefined, isLoading: false } }));

vi.mock('@/hooks/use-phone-numbers', () => ({
  useVoipConfigured: () => ({ data: mocks.state.data, isLoading: mocks.state.isLoading }),
}));
vi.mock('./new-number-client', () => ({
  NewNumberClient: ({ isConfigured }: { isConfigured: boolean }) => <p>{`client configured:${isConfigured}`}</p>,
}));

import NewNumberPage from './page';

describe('NewNumberPage', () => {
  beforeEach(() => {
    mocks.state.data = undefined;
    mocks.state.isLoading = false;
  });

  it('shows a loader while it finds out whether the phone service is configured', () => {
    mocks.state.isLoading = true;
    render(<NewNumberPage />);
    expect(screen.queryByText(/client configured/)).not.toBeInTheDocument();
  });

  it('passes on that the phone service is configured', () => {
    mocks.state.data = true;
    render(<NewNumberPage />);
    expect(screen.getByText('client configured:true')).toBeInTheDocument();
  });

  it('treats an unknown answer as not configured', () => {
    render(<NewNumberPage />);
    expect(screen.getByText('client configured:false')).toBeInTheDocument();
  });
});
