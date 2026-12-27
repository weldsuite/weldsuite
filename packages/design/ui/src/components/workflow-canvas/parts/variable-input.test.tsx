import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { VariableInput } from './variable-input';

afterEach(cleanup);

describe('VariableInput', () => {
  it('keeps the insert button named when there is room for its icon only', () => {
    const onChange = vi.fn();
    render(<VariableInput value="Hello" onChange={onChange} steps={[]} insertButtonLabel="Insert" />);
    expect(screen.getByRole('button', { name: 'Insert' })).toBeTruthy();
    const field = screen.getByDisplayValue('Hello');
    expect(field.className).toContain('pr-10');
    fireEvent.change(field, { target: { value: 'Hello there' } });
    expect(onChange).toHaveBeenCalledWith('Hello there');
  });
});
