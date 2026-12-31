import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { RadioCards } from './radio-cards';

afterEach(cleanup);

const options = [
  { value: 'inline', label: 'In the page', picture: <svg data-testid="picture" /> },
  { value: 'popup', label: 'Popup' },
] as const;

describe('RadioCards', () => {
  it('is a named radio group that says which card is picked', () => {
    render(<RadioCards label="Display" value="inline" onValueChange={() => undefined} options={options} />);
    expect(screen.getByRole('radiogroup', { name: 'Display' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'In the page' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('radio', { name: 'Popup' }).getAttribute('aria-checked')).toBe('false');
    expect(screen.getByTestId('picture').parentElement?.getAttribute('aria-hidden')).toBe('true');
  });

  it('picks a card by clicking anywhere on it', () => {
    const onValueChange = vi.fn();
    render(<RadioCards label="Display" value="inline" onValueChange={onValueChange} options={options} />);
    fireEvent.click(screen.getByText('Popup'));
    expect(onValueChange).toHaveBeenCalledWith('popup');
  });

  it('picks nothing while disabled', () => {
    const onValueChange = vi.fn();
    render(<RadioCards label="Display" value="inline" onValueChange={onValueChange} options={options} disabled />);
    fireEvent.click(screen.getByText('Popup'));
    expect(onValueChange).not.toHaveBeenCalled();
  });
});
