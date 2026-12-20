import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { UsageMeter } from './usage-meter';

afterEach(cleanup);

function parts() {
  const meter = screen.getByRole('meter', { name: 'Recordings' });
  return {
    meter,
    fill: meter.querySelector<HTMLElement>('[data-slot="usage-meter-fill"]'),
    overage: meter.querySelector<HTMLElement>('[data-slot="usage-meter-overage"]'),
  };
}

describe('UsageMeter', () => {
  it('fills the share of the allowance that is used', () => {
    render(<UsageMeter value={2500} max={10000} aria-label="Recordings" />);
    const { meter, fill, overage } = parts();
    expect(meter.getAttribute('aria-valuenow')).toBe('2500');
    expect(meter.getAttribute('aria-valuemax')).toBe('10000');
    expect(fill?.style.width).toBe('25%');
    expect(fill?.classList.contains('bg-primary')).toBe(true);
    expect(overage).toBeNull();
  });

  it('splits into the allowance and the overage above the allowance', () => {
    render(<UsageMeter value={12500} max={10000} tone="danger" aria-label="Recordings" />);
    const { meter, fill, overage } = parts();
    expect(meter.getAttribute('aria-valuemax')).toBe('12500');
    expect(fill?.style.width).toBe('80%');
    expect(fill?.classList.contains('bg-foreground/70')).toBe(true);
    expect(overage?.classList.contains('bg-destructive')).toBe(true);
  });

  it('stays empty without an allowance or with a negative value', () => {
    const { rerender } = render(<UsageMeter value={40} max={0} tone="warning" aria-label="Recordings" />);
    expect(parts().fill?.style.width).toBe('0%');
    expect(parts().fill?.classList.contains('bg-amber-500')).toBe(true);
    rerender(<UsageMeter value={-5} max={100} aria-label="Recordings" />);
    expect(parts().meter.getAttribute('aria-valuenow')).toBe('0');
    expect(parts().fill?.style.width).toBe('0%');
  });
});
