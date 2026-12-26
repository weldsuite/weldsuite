/** The layout buttons of a custom report (WeldDesk, and a WeldFlow project's reports). */

import { useEffect } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Layout } from 'react-grid-layout';
import { ChartArrangementButtons, useChartArrangement } from './chart-arrangement';

const own: Layout[] = [
  { i: 'a', x: 0, y: 0, w: 8, h: 9 },
  { i: 'b', x: 8, y: 0, w: 4, h: 9 },
];
const twoPerRow: Layout[] = [
  { i: 'a', x: 0, y: 0, w: 6, h: 10 },
  { i: 'b', x: 6, y: 0, w: 6, h: 10 },
];

let grid: ReturnType<typeof useChartArrangement>;
const onChange = vi.fn();

beforeEach(() => onChange.mockClear());

function Bar({ stored }: Readonly<{ stored: Layout[] }>) {
  const arrangement = useChartArrangement();
  const { resetLayouts } = arrangement;
  useEffect(() => {
    grid = arrangement;
  });
  useEffect(() => resetLayouts(stored), [stored, resetLayouts]);
  return <ChartArrangementButtons chartArrangement={arrangement} customLabel="Custom" onChange={onChange} />;
}

function open(stored: Layout[]) {
  render(<Bar stored={stored} />);
  const user = userEvent.setup();
  return (name: string) => user.click(screen.getByRole('button', { name }));
}

const pressed = () => screen.getByRole('button', { pressed: true }).textContent;

describe('the chart layout buttons', () => {
  it('puts the saved layout back with Custom after a preset', async () => {
    const click = open(own);
    expect(pressed()).toBe('Custom');
    await click('Custom');
    expect(onChange).not.toHaveBeenCalled();
    await click('2');
    expect(pressed()).toBe('2');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(grid.layouts).toMatchObject(twoPerRow);
    await click('Custom');
    expect(pressed()).toBe('Custom');
    expect(grid.layouts).toEqual(own);
  });

  it('remembers what was dragged together last, not what was saved', async () => {
    const click = open(own);
    const dragged = own.map((layout) => ({ ...layout, h: 5 }));
    act(() => grid.changeLayouts(dragged));
    await click('1');
    await click('3');
    await click('Custom');
    expect(grid.layouts).toEqual(dragged);
  });

  it('shows the preset a saved layout is, and offers Custom once there is one', () => {
    open(twoPerRow);
    expect(pressed()).toBe('2');
    expect(screen.getByRole('button', { name: 'Custom' })).toBeDisabled();
    act(() => grid.changeLayouts(own));
    expect(pressed()).toBe('Custom');
    expect(screen.getByRole('button', { name: 'Custom' })).toBeEnabled();
  });

  it('leaves a removed chart out of the layout it puts back', async () => {
    const click = open(own);
    await click('2');
    act(() => grid.setLayouts((layouts) => layouts.filter(({ i }) => i !== 'b')));
    await click('Custom');
    expect(grid.layouts).toEqual([own[0]]);
  });
});
