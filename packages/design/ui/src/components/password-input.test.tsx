import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PasswordInput } from './password-input';

afterEach(cleanup);

describe('PasswordInput', () => {
  it('hides the password until the toggle shows it', () => {
    render(<PasswordInput aria-label="Password" showLabel="Show password" hideLabel="Hide password" defaultValue="s3cret" />);
    const field = screen.getByLabelText('Password');
    expect(field.getAttribute('type')).toBe('password');

    fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(field.getAttribute('type')).toBe('text');
    const toggle = screen.getByRole('button', { name: 'Hide password' });
    expect(toggle.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(toggle);
    expect(field.getAttribute('type')).toBe('password');
  });

  it('passes the autocomplete through and never submits the form', () => {
    let submitted = false;
    render(
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submitted = true;
        }}
      >
        <PasswordInput aria-label="Password" autoComplete="new-password" showLabel="Show" hideLabel="Hide" />
      </form>,
    );
    expect(screen.getByLabelText('Password').getAttribute('autocomplete')).toBe('new-password');
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(submitted).toBe(false);
  });
});
