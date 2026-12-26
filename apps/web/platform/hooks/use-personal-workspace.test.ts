import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

const env = vi.hoisted(() => ({
  subscription: undefined as Record<string, unknown> | undefined,
  limits: { isSuccess: false, isError: false, data: undefined } as Record<string, unknown>,
}));

vi.mock('@/hooks/queries/use-billing-queries', () => ({
  useSubscription: () => ({ data: env.subscription }),
  usePlanLimits: () => env.limits,
}));

import { usePersonalWorkspace } from './use-personal-workspace';

const read = () => renderHook(() => usePersonalWorkspace()).result.current;
const withMax = (maxMembers: number) => ({ isSuccess: true, isError: false, data: { data: { maxMembers } } });

beforeEach(() => {
  env.subscription = undefined;
  env.limits = { isSuccess: false, isError: false, data: undefined };
});

describe('usePersonalWorkspace', () => {
  it('leaves nothing out for a company, or before the subscription is known', () => {
    const company = { isPersonal: false, hasMembers: true, hasAi: true };
    expect(read()).toEqual(company);
    env.subscription = { audience: null, isPersonal: false, planSlug: 'business', usedSeats: 1 };
    expect(read()).toEqual(company);
  });

  it('knows a workspace that is private by its plan alone, and an older server', () => {
    env.limits = withMax(6);
    env.subscription = { audience: null, isPersonal: true, planSlug: 'family', usedSeats: 1 };
    expect(read()).toEqual({ isPersonal: true, hasMembers: true, hasAi: true });
    env.subscription = { audience: 'personal', planSlug: 'family', usedSeats: 1 };
    expect(read().isPersonal).toBe(true);
  });

  it('has no members on a plan for one person, unless there are some already', () => {
    env.limits = withMax(1);
    env.subscription = { isPersonal: true, planSlug: 'personal-free', usedSeats: 1 };
    expect(read()).toEqual({ isPersonal: true, hasMembers: false, hasAi: false });
    env.subscription = { isPersonal: true, planSlug: 'personal-free', usedSeats: 2 };
    expect(read().hasMembers).toBe(true);
  });

  it('keeps the members when the limits cannot be loaded', () => {
    env.limits = { isSuccess: false, isError: true, data: undefined };
    env.subscription = { isPersonal: true, planSlug: 'duo', usedSeats: 1 };
    expect(read().hasMembers).toBe(true);
  });
});
