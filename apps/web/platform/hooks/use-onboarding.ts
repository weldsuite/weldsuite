
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAppApiClient } from '@/lib/api/use-app-api';
import { isAppOffered, offeredModules } from '@/lib/edition';
import { getAppName } from '@/lib/apps/app-registry';
import type { OnboardingSignUpOptions } from '@weldsuite/app-api-client/schemas/onboarding';

const onboardingKeys = {
  all: ['onboarding'] as const,
  status: () => [...onboardingKeys.all, 'status'] as const,
  databaseStatus: () => [...onboardingKeys.all, 'database-status'] as const,
  userInfo: () => [...onboardingKeys.all, 'user-info'] as const,
  country: () => [...onboardingKeys.all, 'country'] as const,
  signUpOptions: () => [...onboardingKeys.all, 'sign-up-options'] as const,
  availableApps: () => [...onboardingKeys.all, 'available-apps'] as const,
};

interface OnboardingStatusData {
  completed: boolean;
  hasOrganization: boolean;
}

interface DatabaseStatusData {
  provisioned: boolean;
  migrated: boolean;
  /** 'pending' | 'provisioning' | 'ready' | 'failed' — present on newer API responses. */
  status?: 'pending' | 'provisioning' | 'ready' | 'failed';
  /** True when provisioning terminally failed and the user should retry. */
  failed?: boolean;
}

interface UserInfoData {
  user: {
    firstName: string;
    lastName: string;
    email: string;
    imageUrl?: string;
  };
  organization: {
    id: string;
    name: string;
  } | null;
}

interface AppDefinition {
  code: string;
  name: string;
  description: string;
  icon: string;
  category: string;
  path: string;
  overview?: string | null;
  features?: string[];
  howItWorks?: { title: string; description: string }[];
  version?: string;
  provider?: string | null;
}

export function useOnboardingStatus() {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: onboardingKeys.status(),
    queryFn: async () => {
      const client = await getClient();
      const result = await client.get<{ data: OnboardingStatusData }>('/onboarding/status');
      return result.data;
    },
  });
}

/** A new workspace is ready within a second or so: ask often, and stop once it is. */
export function databaseStatusInterval(status: DatabaseStatusData | undefined): number | false {
  if (status?.provisioned && status.migrated) return false;
  return status?.failed ? 2000 : 500;
}

export function useDatabaseStatus(enabled = true) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: onboardingKeys.databaseStatus(),
    queryFn: async () => {
      const client = await getClient();
      const result = await client.get<{ data: DatabaseStatusData }>('/onboarding/database-status');
      return result.data;
    },
    enabled,
    refetchInterval: (query) => databaseStatusInterval(query.state.data),
  });
}

export function useUserAndOrgInfo(enabled = true) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: onboardingKeys.userInfo(),
    queryFn: async () => {
      const client = await getClient();
      const result = await client.get<{ data: UserInfoData }>('/onboarding/user-info');
      return result.data;
    },
    enabled,
  });
}

/**
 * The country the person's connection comes from (ISO 3166-1 alpha-2), which
 * the server reads from its IP geo database; `null` when it can't tell. The
 * workspace setup starts its country picker on it. Not retried: the picker
 * falls back to the browser's languages rather than wait.
 */
export function useRequestCountry(enabled = true) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: onboardingKeys.country(),
    queryFn: async () => {
      const client = await getClient();
      const result = await client.get<{ data: { country: string | null } }>('/onboarding/country');
      return result.data.country;
    },
    enabled,
    retry: false,
    staleTime: Infinity,
  });
}

/**
 * What sign-up offers besides a workspace for work: `personal` is null until
 * a plan for private people is on sale. Not retried: without an answer the
 * setup goes on as one for work.
 */
export function useSignUpOptions(enabled = true) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: onboardingKeys.signUpOptions(),
    queryFn: async () => {
      const client = await getClient();
      const result = await client.get<{ data: OnboardingSignUpOptions }>('/onboarding/sign-up-options');
      return result.data;
    },
    enabled,
    retry: false,
    staleTime: Infinity,
  });
}

/** Edition flags (4.F3): a new workspace can only pick apps whose module this deployment serves. */
const selectOfferedApps = (apps: AppDefinition[]) => apps.filter((app) => isAppOffered(app.code));

export function useAvailableApps() {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: onboardingKeys.availableApps(),
    queryFn: async () => {
      const client = await getClient();
      const result = await client.get<{ data: AppDefinition[] }>('/onboarding/available-apps');
      // The fallback catalog still names apps "CRM", "Helpdesk", "Mail": show
      // each app's product name instead.
      return (result.data || []).map((app) => ({ ...app, name: getAppName(app.code, app.name) }));
    },
    // Global offers every module: no filtering, the cached array as-is.
    select: offeredModules() ? selectOfferedApps : undefined,
  });
}

/**
 * Save the person's name (on their identity provider's account) and whether
 * they want product updates, before the workspace exists. Fields left out
 * stay as they are.
 */
export function useSaveOnboardingProfile() {
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async (data: { firstName?: string; lastName?: string; productUpdates?: boolean }) => {
      const client = await getClient();
      return client.post<{ data: { success: boolean } }>('/onboarding/profile', data);
    },
  });
}

export function useCompleteOnboarding() {
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async (data: Record<string, unknown>) => {
      const client = await getClient();
      return client.post<{ data: { success: boolean; clerkOrgId?: string; workspaceId?: string } }>('/onboarding/complete', data);
    },
  });
}

/**
 * Create an ADDITIONAL workspace from within the platform. Goes through the same
 * server-side path as the onboarding wizard (app-api → workspace-worker /api/onboard)
 * so the new workspace is created + provisioned identically — default apps installed,
 * sample data skipped, single provisioning trigger. Returns the new org + workspace ids.
 */
export function useCreateWorkspace() {
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async (input: {
      name: string;
      region?: string;
      selectedApps?: string[];
      country?: string;
      /** Left out where only work is offered. */
      audience?: 'work' | 'personal';
    }) => {
      const client = await getClient();
      const result = await client.post<{
        data: {
          success: boolean;
          organizationId?: string;
          workspaceId?: string;
          /** True when the workspace was provisioned instantly from a warm
           *  pre-migrated database slot — no polling needed, switch right away. */
          ready?: boolean;
        };
      }>('/onboarding/create-workspace', input);
      return result.data;
    },
  });
}

export function useRetryProvisioning() {
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async () => {
      const client = await getClient();
      return client.post<{ data: { success: boolean } }>('/onboarding/retry', {});
    },
  });
}

export function useFinalizeOnboarding() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const client = await getClient();
      return client.post<{ data: { success: boolean } }>('/onboarding/finalize', {});
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: onboardingKeys.all });
    },
  });
}
