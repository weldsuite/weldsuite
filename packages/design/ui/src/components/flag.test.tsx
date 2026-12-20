import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { Flag } from './flag';

afterEach(cleanup);

function Drawing({ className, preserveAspectRatio }: Readonly<{ className?: string; preserveAspectRatio?: string }>) {
  return <svg data-testid="drawing" className={className} preserveAspectRatio={preserveAspectRatio} />;
}

describe('Flag', () => {
  it('fills its frame with the drawing, cropped to the frame', () => {
    render(<Flag icon={Drawing} className="ml-1" />);
    const drawing = screen.getByTestId('drawing');
    expect(drawing.getAttribute('class')).toBe('size-full');
    expect(drawing.getAttribute('preserveAspectRatio')).toBe('xMidYMid slice');
    expect(drawing.parentElement?.className).toContain('ml-1');
  });

  it('is hidden from screen readers next to a name', () => {
    render(<Flag icon={Drawing} />);
    expect(screen.getByTestId('drawing').parentElement?.getAttribute('aria-hidden')).toBe('true');
  });

  it('reads its name on its own', () => {
    render(<Flag icon={Drawing} label="Netherlands" />);
    expect(screen.getByText('Netherlands').className).toBe('sr-only');
    expect(screen.getByTestId('drawing').parentElement?.getAttribute('aria-hidden')).toBeNull();
  });
});
