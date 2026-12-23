import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { withRangeSelected } from '@/lib/range-selection';
import { useShiftRangeSelect } from './use-shift-range-select';

function List({ ids, disabled = [] }: Readonly<{ ids: string[]; disabled?: string[] }>) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const { checkboxProps } = useShiftRangeSelect({
    isSelected: (id) => selected.has(id),
    setSelected: (rangeIds, on) => setSelected((current) => withRangeSelected(current, rangeIds, on)),
  });
  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  return (
    <ul>
      {ids.map((id) => (
        <li key={id}>
          <Checkbox
            aria-label={id}
            checked={selected.has(id)}
            disabled={disabled.includes(id)}
            onCheckedChange={() => toggle(id)}
            {...checkboxProps(id)}
          />
        </li>
      ))}
    </ul>
  );
}

const ticked = () =>
  screen.getAllByRole('checkbox').filter((box) => box.getAttribute('data-state') === 'checked').map((box) => box.getAttribute('aria-label'));

describe('useShiftRangeSelect', () => {
  it('ticks every row between the last clicked one and the Shift-clicked one', () => {
    render(<List ids={['a', 'b', 'c', 'd', 'e']} />);
    fireEvent.click(screen.getByLabelText('b'));
    fireEvent.click(screen.getByLabelText('d'), { shiftKey: true });
    expect(ticked()).toEqual(['b', 'c', 'd']);
  });

  it('unticks the range when the Shift-clicked row is ticked', () => {
    render(<List ids={['a', 'b', 'c', 'd', 'e']} />);
    fireEvent.click(screen.getByLabelText('a'));
    fireEvent.click(screen.getByLabelText('e'), { shiftKey: true });
    fireEvent.click(screen.getByLabelText('c'), { shiftKey: true });
    expect(ticked()).toEqual(['a', 'b']);
  });

  it('is a plain toggle when no row was clicked before', () => {
    render(<List ids={['a', 'b', 'c']} />);
    fireEvent.click(screen.getByLabelText('c'), { shiftKey: true });
    expect(ticked()).toEqual(['c']);
  });

  it('leaves no focus on a box clicked with the mouse, so Shift draws no focus ring on it', () => {
    render(<List ids={['a', 'b']} />);
    const box = screen.getByLabelText('a');
    box.focus();
    fireEvent.click(box, { detail: 1 });
    expect(document.activeElement).not.toBe(box);
  });

  it('keeps focus on a box ticked from the keyboard', () => {
    render(<List ids={['a', 'b']} />);
    const box = screen.getByLabelText('a');
    box.focus();
    fireEvent.click(box, { detail: 0 });
    expect(document.activeElement).toBe(box);
  });

  it('leaves disabled rows out of the range', () => {
    render(<List ids={['a', 'b', 'c', 'd']} disabled={['b']} />);
    fireEvent.click(screen.getByLabelText('a'));
    fireEvent.click(screen.getByLabelText('d'), { shiftKey: true });
    expect(ticked()).toEqual(['a', 'c', 'd']);
  });
});
