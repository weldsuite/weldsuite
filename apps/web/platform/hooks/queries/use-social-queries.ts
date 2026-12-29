/**
 * Social query + mutation hooks.
 *
 * Backed by the unified app-api (`apps/workers/app-api`). Every hook resolves
 * to a typed domain client from `@weldsuite/app-api-client` via
 * `useAppApi()`.
 */

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAppApi } from '@/lib/api/use-app-api';
import type { CreateSocialAccount, SocialApp } from '@weldsuite/app-api-client/domains/social';
import { refreshAfterDelete } from '@/lib/refresh-after-delete';

// =============================================================================
// Query keys
// =============================================================================

const socialKeys = {
  all: ['social'] as const,
  accounts: () => [...socialKeys.all, 'accounts'] as const,
  apps: () => [...socialKeys.all, 'apps'] as const,
  posts: (params?: Record<string, unknown>) => [...socialKeys.all, 'posts', params] as const,
  post: (id: string) => [...socialKeys.all, 'posts', id] as const,
  campaigns: () => [...socialKeys.all, 'campaigns'] as const,
  campaign: (id: string) => [...socialKeys.all, 'campaigns', id] as const,
  media: () => [...socialKeys.all, 'media'] as const,
  approvals: (params?: Record<string, unknown>) => [...socialKeys.all, 'approvals', params] as const,
  team: () => [...socialKeys.all, 'team'] as const,
  stats: () => [...socialKeys.all, 'stats'] as const,
  analyticsOverview: () => [...socialKeys.all, 'analytics', 'overview'] as const,
  settings: () => [...socialKeys.all, 'settings'] as const,
  timezones: () => [...socialKeys.all, 'settings', 'timezones'] as const,
};

// =============================================================================
// Analytics
// =============================================================================

export function useSocialDashboardStats() {
  const { social } = useAppApi();
  return useQuery({
    queryKey: socialKeys.stats(),
    queryFn: () => social.analytics.stats(),
  });
}

export function useSocialAnalyticsOverview() {
  const { social } = useAppApi();
  return useQuery({
    queryKey: socialKeys.analyticsOverview(),
    queryFn: () => social.analytics.overview(),
  });
}

// =============================================================================
// Posts
// =============================================================================

export function useSocialPosts(params?: Record<string, unknown>) {
  const { social } = useAppApi();
  return useQuery({
    queryKey: socialKeys.posts(params),
    queryFn: () => social.posts.list(params),
  });
}
export function useCreateSocialPost() {
  const { social } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) => social.posts.create(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: socialKeys.posts() });
    },
  });
}

export function useUpdateSocialPost() {
  const { social } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: string } & Record<string, unknown>) =>
      social.posts.update(id, data),
    onSuccess: (_res, { id }) => {
      qc.invalidateQueries({ queryKey: socialKeys.post(id) });
      qc.invalidateQueries({ queryKey: socialKeys.posts() });
    },
  });
}

export function useDeleteSocialPost() {
  const { social } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => social.posts.remove(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: socialKeys.posts() });
    },
  });
}

export function usePublishSocialPost() {
  const { social } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => social.posts.publish(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: socialKeys.all });
    },
  });
}

// =============================================================================
// Accounts
// =============================================================================

/** The networks this install can connect accounts at. */
export function useSocialApps() {
  const { social } = useAppApi();
  return useQuery({
    queryKey: socialKeys.apps(),
    queryFn: () => social.accounts.apps(),
    staleTime: Infinity,
  });
}

/** Sends the member to the network to give WeldSocial access. */
export function useConnectSocialAccount() {
  const { social } = useAppApi();
  return useMutation({
    mutationFn: (app: SocialApp['id']) => social.accounts.connect(app),
    onSuccess: (response) => {
      window.location.assign(response.data.url);
    },
  });
}

export function useSocialAccounts() {
  const { social } = useAppApi();
  return useQuery({
    queryKey: socialKeys.accounts(),
    queryFn: () => social.accounts.list({ limit: 100 }),
  });
}

export function useCreateSocialAccount() {
  const { social } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateSocialAccount) => social.accounts.create(data),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: socialKeys.all });
    },
  });
}

export function useDisconnectSocialAccount() {
  const { social } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => social.accounts.remove(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: socialKeys.accounts() });
    },
  });
}

// =============================================================================
// Campaigns
// =============================================================================

export function useSocialCampaigns() {
  const { social } = useAppApi();
  return useQuery({
    queryKey: socialKeys.campaigns(),
    queryFn: () => social.campaigns.list(),
  });
}

export function useCreateSocialCampaign() {
  const { social } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) => social.campaigns.create(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: socialKeys.campaigns() });
    },
  });
}

export function useUpdateSocialCampaign() {
  const { social } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: string } & Record<string, unknown>) =>
      social.campaigns.update(id, data),
    onSuccess: (_res, { id }) => {
      qc.invalidateQueries({ queryKey: socialKeys.campaign(id) });
      qc.invalidateQueries({ queryKey: socialKeys.campaigns() });
    },
  });
}

export function useDeleteSocialCampaign() {
  const { social } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => social.campaigns.remove(id),
    onSuccess: (_data, id) => {
      refreshAfterDelete(qc, id, [socialKeys.campaigns()]);
    },
  });
}

// =============================================================================
// Media
// =============================================================================

export function useSocialMedia() {
  const { social } = useAppApi();
  return useQuery({
    queryKey: socialKeys.media(),
    queryFn: () => social.media.list(),
  });
}

export function useCreateSocialMedia() {
  const { social } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) => social.media.create(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: socialKeys.media() });
    },
  });
}
// =============================================================================
// Approvals
// =============================================================================

export function useSocialApprovals(params?: Record<string, unknown>) {
  const { social } = useAppApi();
  return useQuery({
    queryKey: socialKeys.approvals(params),
    queryFn: () => social.approvals.list(params),
  });
}

export function useUpdateSocialApproval() {
  const { social } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: string } & Record<string, unknown>) =>
      social.approvals.update(id, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: socialKeys.approvals() });
      qc.invalidateQueries({ queryKey: socialKeys.posts() });
    },
  });
}

export function useCreateSocialApproval() {
  const { social } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) => social.approvals.create(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: socialKeys.approvals() });
      qc.invalidateQueries({ queryKey: socialKeys.posts() });
    },
  });
}

export function useApproveSocialApproval() {
  const { social } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, decisionNotes }: { id: string; decisionNotes?: string }) =>
      social.approvals.approve(id, { decisionNotes }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: socialKeys.approvals() });
      qc.invalidateQueries({ queryKey: socialKeys.posts() });
    },
  });
}

export function useRejectSocialApproval() {
  const { social } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      decisionNotes,
      rejectionReason,
      revision,
    }: {
      id: string;
      decisionNotes?: string;
      rejectionReason?: string;
      revision?: boolean;
    }) => social.approvals.reject(id, { decisionNotes, rejectionReason, revision }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: socialKeys.approvals() });
      qc.invalidateQueries({ queryKey: socialKeys.posts() });
    },
  });
}

// =============================================================================
// Team
// =============================================================================

export function useSocialTeam() {
  const { social } = useAppApi();
  return useQuery({
    queryKey: socialKeys.team(),
    // The server's largest page: the invite picker leaves out everyone listed here.
    queryFn: () => social.team.list({ limit: 100 }),
  });
}

export function useCreateSocialTeamMember() {
  const { social } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) => social.team.create(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: socialKeys.team() });
    },
  });
}

export function useDeleteSocialTeamMember() {
  const { social } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => social.team.remove(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: socialKeys.team() });
    },
  });
}

// =============================================================================
// Settings
// =============================================================================

export function useSocialSettings() {
  const { social } = useAppApi();
  return useQuery({
    queryKey: socialKeys.settings(),
    queryFn: () => social.settings.get(),
  });
}

export function useUpdateSocialSettings() {
  const { social } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) => social.settings.update(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: socialKeys.settings() });
    },
  });
}

export function useSocialTimezones() {
  const { social } = useAppApi();
  return useQuery({
    queryKey: socialKeys.timezones(),
    queryFn: () => social.settings.timezones(),
  });
}
