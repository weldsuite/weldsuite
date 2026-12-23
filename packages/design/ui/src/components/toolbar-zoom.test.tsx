import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { stepZoom, ToolbarZoom } from './toolbar-zoom';

afterEach(cleanup);

const LEVELS = [0.5, 0.75, 1, 1.5, 2];
const labels = { group: 'Zoom', zoomOut: 'Zoom out', zoomIn: 'Zoom in', reset: 'Zoom to 100%' };

describe('stepZoom', () => {
  it('steps to the next level either way, from a level or between two', () => {
    expect(stepZoom(LEVELS, 1, 1)).toBe(1.5);
    expect(stepZoom(LEVELS, 1, -1)).toBe(0.75);
    expect(stepZoom(LEVELS, 0.62, 1)).toBe(0.75);
    expect(stepZoom(LEVELS, 0.62, -1)).toBe(0.5);
  });

  it('stays put past the ends', () => {
    expect(stepZoom(LEVELS, 2, 1)).toBe(2);
    expect(stepZoom(LEVELS, 0.5, -1)).toBe(0.5);
  });
});

describe('ToolbarZoom', () => {
  it('shows the level and runs its three buttons', () => {
    const onZoomOut = vi.fn();
    const onZoomIn = vi.fn();
    const onReset = vi.fn();
    render(<ToolbarZoom zoom={0.75} labels={labels} onZoomOut={onZoomOut} onZoomIn={onZoomIn} onReset={onReset} />);

    expect(screen.getByRole('group', { name: 'Zoom' })).toBeTruthy();
    const reset = screen.getByRole('button', { name: 'Zoom to 100%' });
    expect(reset.textContent).toBe('75%');
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    fireEvent.click(reset);
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect([onZoomOut.mock.calls.length, onReset.mock.calls.length, onZoomIn.mock.calls.length]).toEqual([1, 1, 1]);
  });

  it('shows a text instead of the percentage, and greys out a step that goes nowhere', () => {
    render(<ToolbarZoom zoom={0.62} valueText="Fit" canZoomIn={false} labels={labels} onZoomOut={vi.fn()} onZoomIn={vi.fn()} onReset={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Zoom to 100%' }).textContent).toBe('Fit');
    expect((screen.getByRole('button', { name: 'Zoom in' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Zoom out' }) as HTMLButtonElement).disabled).toBe(false);
  });
});
