import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NumberInput } from './number-input';

function Stepper({
  start,
  onLimit,
  disabled,
}: Readonly<{ start: number | undefined; onLimit?: (limit: 'min' | 'max') => void; disabled?: boolean }>) {
  const [value, setValue] = useState<number | undefined>(start);
  return (
    <>
      <label htmlFor="seats">Seats</label>
      <NumberInput id="seats" stepper min={1} max={3} value={value} onValueChange={setValue} onLimit={onLimit} disabled={disabled} />
    </>
  );
}

const seats = () => screen.getByLabelText('Seats') as HTMLInputElement;
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;

describe('NumberInput', () => {
  afterEach(cleanup);

  it('holds a number, or nothing while the field is empty', () => {
    const onValueChange = vi.fn();
    render(<NumberInput aria-label="Days" value={25} onValueChange={onValueChange} />);
    const field = screen.getByRole('spinbutton', { name: 'Days' });
    fireEvent.change(field, { target: { value: '7' } });
    expect(onValueChange).toHaveBeenLastCalledWith(7);
    fireEvent.change(field, { target: { value: '' } });
    expect(onValueChange).toHaveBeenLastCalledWith(undefined);
  });

  it('steps with − and + within min and max', () => {
    render(<Stepper start={2} />);
    fireEvent.click(button('Increase'));
    expect(seats().value).toBe('3');
    expect(button('Increase').disabled).toBe(true);

    fireEvent.click(button('Decrease'));
    fireEvent.click(button('Decrease'));
    expect(seats().value).toBe('1');
    expect(button('Decrease').disabled).toBe(true);
  });

  it('starts an empty stepper from min', () => {
    render(<Stepper start={undefined} />);
    fireEvent.click(button('Increase'));
    expect(seats().value).toBe('2');
  });

  it('with onLimit, keeps a button at its limit pressable and reports the press instead of stepping', () => {
    const onLimit = vi.fn();
    render(<Stepper start={3} onLimit={onLimit} />);
    const increase = button('Increase');
    expect(increase.disabled).toBe(false);
    expect(increase.getAttribute('aria-disabled')).toBe('true');

    fireEvent.click(increase);
    expect(onLimit).toHaveBeenCalledWith('max');
    expect(seats().value).toBe('3');

    fireEvent.click(button('Decrease'));
    expect(seats().value).toBe('2');
    expect(onLimit).toHaveBeenCalledTimes(1);
  });

  it('disables both buttons and the field when disabled, onLimit or not', () => {
    render(<Stepper start={3} onLimit={vi.fn()} disabled />);
    expect(button('Increase').disabled).toBe(true);
    expect(button('Decrease').disabled).toBe(true);
    expect(seats().disabled).toBe(true);
  });
});
