import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

let granted: string[];
vi.mock('@weldsuite/permissions/react', () => ({
  usePermissions: () => ({ can: (key: string) => granted.includes(key) }),
}));
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ userId: 'user_1' }) }));

import { useCanManageMeeting } from './use-can-manage-meeting';

describe('useCanManageMeeting', () => {
  beforeEach(() => {
    granted = ['weldmeet:meetings:update', 'weldmeet:meetings:delete'];
  });

  it('lets the organizer manage the meeting, not someone who was only invited', () => {
    const { result } = renderHook(() => useCanManageMeeting());
    expect(result.current({ organizerId: 'user_1' })).toBe(true);
    expect(result.current({ organizerId: 'user_2' })).toBe(false);
  });

  it('lets a holder of meetings:scope:all manage every meeting', () => {
    granted.push('weldmeet:meetings:scope:all');
    const { result } = renderHook(() => useCanManageMeeting());
    expect(result.current({ organizerId: 'user_2' })).toBe(true);
  });
});
