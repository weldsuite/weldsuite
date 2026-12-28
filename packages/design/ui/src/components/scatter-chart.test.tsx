import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ScatterChart } from './scatter-chart';

vi.mock('@weldsuite/ui/hooks/use-element-size', () => ({
  useElementSize: () => [() => undefined, { width: 600, height: 256 }],
}));

const points = [
  { key: 'a', label: 'A', x: 10, y: 2 },
  { key: 'b', label: 'B', x: 20, y: 4 },
];

describe('ScatterChart', () => {
  it('lists every point for assistive tech', () => {
    render(<ScatterChart points={points} xLabel="Day" yLabel="Days" />);
    expect(screen.getByRole('row', { name: 'A 10 2' })).toBeTruthy();
    expect(screen.getAllByRole('row')).toHaveLength(3);
  });

  it('draws a dashed line per guide and names the ends of a fixed x axis', () => {
    const { container } = render(
      <ScatterChart
        points={points}
        xLabel="Day"
        yLabel="Days"
        xDomain={[5, 25]}
        guides={[
          { key: 'p50', value: 3 },
          { key: 'p85', value: 40, line: 'dotted' },
        ]}
      />,
    );
    const guides = [...container.querySelectorAll('line[stroke-dasharray]')];
    expect(guides.map((line) => line.getAttribute('stroke-dasharray'))).toEqual(['6 4', '2 3']);
    // A guide above every point still falls inside the plot.
    expect(Number(guides[1]?.getAttribute('y1'))).toBeGreaterThanOrEqual(8);
    expect(screen.getByText('5')).toBeTruthy();
    expect(screen.getByText('25')).toBeTruthy();
  });

  it('has no guides unless asked', () => {
    const { container } = render(<ScatterChart points={points} xLabel="Day" yLabel="Days" />);
    expect(container.querySelector('line[stroke-dasharray]')).toBeNull();
  });
});
