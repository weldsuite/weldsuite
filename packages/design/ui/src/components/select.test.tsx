import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './select';

afterEach(cleanup);

describe('Select in a form', () => {
  it("does not report the hidden native select's empty value as a choice", () => {
    const onValueChange = vi.fn();
    const { container } = render(
      <form>
        <Select value="nl" onValueChange={onValueChange}>
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="nl">Nederlands</SelectItem>
            <SelectItem value="en">English</SelectItem>
          </SelectContent>
        </Select>
      </form>,
    );
    const native = container.querySelector('select') as HTMLSelectElement;
    expect(native).toBeTruthy();
    fireEvent.change(native, { target: { value: '' } });
    expect(onValueChange).not.toHaveBeenCalled();
    fireEvent.change(native, { target: { value: 'en' } });
    expect(onValueChange).toHaveBeenCalledWith('en');
  });
});
