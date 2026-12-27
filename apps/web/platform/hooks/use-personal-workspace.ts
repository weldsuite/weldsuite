import { usePlanLimits, useSubscription } from '@/hooks/queries/use-billing-queries';

/** The free plan of private people; it has no AI. */
const PERSONAL_FREE_SLUG = 'personal-free';

export interface PersonalWorkspace {
  /** A private person's workspace, a duo's or a family's. False until the subscription is known, and for every company. */
  isPersonal: boolean;
  /** Whether there are members to manage: always for a company, and for private people on a plan for more than one person. */
  hasMembers: boolean;
  /** Whether the plan comes with AI: every plan but the free one of private people. */
  hasAi: boolean;
}

/** Whether this workspace is on a plan for private people, and what of the settings that leaves. */
export function usePersonalWorkspace(): PersonalWorkspace {
  const { data: subscription } = useSubscription();
  // `isPersonal` also knows a workspace that is private by its plan alone; an older server sends only `audience`.
  const isPersonal = subscription?.isPersonal ?? subscription?.audience === 'personal';
  const limits = usePlanLimits(isPersonal);

  if (!isPersonal || !subscription) return { isPersonal: false, hasMembers: true, hasAi: true };
  // A Duo that moved to Free still has its second member. Limits that failed to load hide nothing.
  const planTakesMore = limits.isError || (limits.isSuccess && limits.data?.data?.maxMembers !== 1);
  return {
    isPersonal: true,
    hasMembers: subscription.usedSeats > 1 || planTakesMore,
    hasAi: subscription.planSlug !== PERSONAL_FREE_SLUG,
  };
}
