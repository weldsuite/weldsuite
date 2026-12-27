import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Heatmap } from './heatmap';

const strengths = (container: HTMLElement) =>
  [...container.querySelectorAll<HTMLElement>('tbody td > div')].map((cell) => Number(/(\d+)%/.exec(cell.style.backgroundColor)?.[1]));

afterEach(cleanup);

describe('Heatmap with squares', () => {
  it('sets a single event clearly apart from none', () => {
    const props = { rows: ['Mon'], columns: ['a', 'b', 'c'], values: [[0, 1, 100]], valueLabel: 'Events' };
    const { container: plain } = render(<Heatmap {...props} />);
    const { container: squares } = render(<Heatmap {...props} squares />);
    expect(strengths(plain)).toEqual([8, 9, 100]);
    expect(strengths(squares)).toEqual([8, 32, 100]);
  });

  it('writes only the named rows and keeps the others for assistive tech', () => {
    render(<Heatmap squares rows={['Mon', 'Tue']} rowTicks={[0]} columns={['a']} values={[[1], [2]]} valueLabel="Events" />);
    expect(screen.getByText('Mon').className).not.toContain('sr-only');
    expect(screen.getByText('Tue').className).toContain('sr-only');
    expect(screen.getByRole('rowheader', { name: 'Tue' })).toBeTruthy();
  });
});
