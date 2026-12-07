import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { SidebarMenuSkeleton } from './sidebar';

afterEach(cleanup);

describe('SidebarMenuSkeleton', () => {
  it('gives its text bar a width from 50 to 89%, and an icon when asked', () => {
    const { container } = render(<SidebarMenuSkeleton showIcon />);
    const text = container.querySelector<HTMLElement>('[data-sidebar="menu-skeleton-text"]');
    const width = /^(\d+)%$/.exec(text?.style.getPropertyValue('--skeleton-width') ?? '');
    expect(width).not.toBeNull();
    expect(Number(width![1])).toBeGreaterThanOrEqual(50);
    expect(Number(width![1])).toBeLessThan(90);
    expect(container.querySelector('[data-sidebar="menu-skeleton-icon"]')).not.toBeNull();
  });
});
