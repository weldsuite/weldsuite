import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MultiSelect } from './multi-select';

afterEach(cleanup);

const OPTIONS = [
  { value: 'ann', label: 'Ann Smit' },
  { value: 'bo', label: 'Bo de Vries' },
];

describe('MultiSelect', () => {
  it('announces an error and the text that explains it', () => {
    render(
      <>
        <MultiSelect options={OPTIONS} value={[]} onChange={() => {}} aria-label="People" aria-describedby="people-error" aria-invalid />
        <p id="people-error">Pick at least one person</p>
      </>,
    );
    const trigger = screen.getByRole('combobox', { name: 'People' });
    expect(trigger.getAttribute('aria-invalid')).toBe('true');
    expect(trigger.getAttribute('aria-describedby')).toBe('people-error');
    expect(trigger.parentElement?.classList.contains('border-destructive')).toBe(true);
  });

  it('leaves the error attributes off a valid field', () => {
    render(<MultiSelect options={OPTIONS} value={['bo']} onChange={() => {}} aria-label="People" />);
    const trigger = screen.getByRole('combobox', { name: 'People' });
    expect(trigger.hasAttribute('aria-invalid')).toBe(false);
    expect(trigger.hasAttribute('aria-describedby')).toBe(false);
    expect(trigger.parentElement?.classList.contains('border-destructive')).toBe(false);
  });
});
