import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

const { numbers } = vi.hoisted(() => ({
  numbers: { data: undefined as unknown[] | undefined, isLoading: false, isError: true, refetch: vi.fn() },
}));
vi.mock('@/hooks/use-phone-numbers', () => ({
  usePhoneNumbers: () => numbers,
  useVoipConfigured: () => ({ data: true, isLoading: false, isError: false, refetch: vi.fn() }),
}));
vi.mock('./phone-number-settings-client', () => ({
  PhoneNumberSettingsClient: ({ phoneNumbers }: { phoneNumbers: unknown[] }) => <p>{phoneNumbers.length} numbers</p>,
}));

import PhoneNumberSettingsPage from './page';

it('says that the numbers could not be loaded, not that there are none', () => {
  const { rerender } = render(<PhoneNumberSettingsPage />);
  expect(screen.queryByText('0 numbers')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(numbers.refetch).toHaveBeenCalledOnce();

  // A refresh that fails later leaves the numbers that are there on screen.
  numbers.data = [{}];
  rerender(<PhoneNumberSettingsPage />);
  expect(screen.getByText('1 numbers')).toBeTruthy();
});
