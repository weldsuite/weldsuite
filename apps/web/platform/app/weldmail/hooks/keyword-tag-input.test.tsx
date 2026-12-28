import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@/lib/i18n/provider';
import { KeywordTagInput } from './use-mail-sidebar-items';

function Keywords() {
  const [value, setValue] = useState('');
  return (
    <I18nProvider>
      <label htmlFor="keywords">Keywords</label>
      <KeywordTagInput id="keywords" value={value} onChange={setValue} />
      <output>{value}</output>
    </I18nProvider>
  );
}

describe('KeywordTagInput', () => {
  it('keeps every word of a pasted list', () => {
    render(<Keywords />);
    const input = screen.getByLabelText('Keywords');

    fireEvent.change(input, { target: { value: 'hotel, flight, train, taxi' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(screen.getByRole('status').textContent).toBe('hotel, flight, train, taxi');
  });

  it('adds a word once', () => {
    render(<Keywords />);
    const input = screen.getByLabelText('Keywords');

    fireEvent.change(input, { target: { value: 'hotel, hotel,' } });

    expect(screen.getByRole('status').textContent).toBe('hotel');
  });
});
