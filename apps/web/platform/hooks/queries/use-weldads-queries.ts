import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAppApiClient } from '@/lib/api/use-app-api';
import type { DataResponse, ListResponse } from '@weldsuite/core-api-client/types';
import { buildQueryString } from '@weldsuite/core-api-client/types';

export interface AdPlatformConnection {
  id: string;
  platform: 'facebook' | 'google';
  status: 'active' | 'error' | 'pending_reauth';
  metaUserId?: string | null;
  metaUserName?: string | null;
  tokenExpiresAt?: string | null;
  lastSyncAt?: string | null;
  lastError?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdAccount {
  id: string;
  connectionId: string;
  platformAccountId: string;
  name: string;
  currency?: string | null;
  timezone?: string | null;
  status?: string | null;
  isSelected: boolean;
}

/** An account kept in WeldSuite only: no platform gave it an id, so it carries its own. */
export const isAddedByHand = (account: AdAccount): boolean => account.platformAccountId === account.id;

export interface CreateAdAccountInput {
  platform: AdPlatformConnection['platform'];
  name: string;
  currency: string;
}

export interface AdCampaignRow {
  id: string;
  adAccountId: string;
  platformCampaignId: string;
  name: string;
  status?: string | null;
  objective?: string | null;
  dailyBudget?: number | null;
  lifetimeBudget?: number | null;
  currency?: string | null;
  metrics?: {
    spend?: string;
    impressions?: string;
    clicks?: string;
    ctr?: string;
    cpc?: string;
    reach?: string;
  } | null;
  metricsSyncedAt?: string | null;
  syncStatus?: 'local' | 'pending_push' | 'synced' | 'error' | null;
  syncError?: string | null;
  lastSyncedAt?: string | null;
  accountName?: string;
  platformAccountId?: string;
}

export const weldadsKeys = {
  all: ['weldads'] as const,
  connections: () => [...weldadsKeys.all, 'connections'] as const,
  accounts: () => [...weldadsKeys.all, 'accounts'] as const,
  campaigns: (params?: Record<string, unknown>) => [...weldadsKeys.all, 'campaigns', params ?? {}] as const,
};

export function useWeldAdsConnections() {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: weldadsKeys.connections(),
    queryFn: async () => {
      const client = await getClient();
      const res = await client.get<DataResponse<AdPlatformConnection[]>>('/ad-connections');
      return res.data;
    },
  });
}

/** Every ad account of the workspace, on any connection. */
export function useWeldAdsAccounts() {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: weldadsKeys.accounts(),
    queryFn: async () => {
      const client = await getClient();
      const res = await client.get<DataResponse<AdAccount[]>>('/ad-accounts');
      return res.data;
    },
  });
}

export function useWeldAdsCampaigns(params?: { limit?: number; adAccountId?: string }) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: weldadsKeys.campaigns(params),
    queryFn: async () => {
      const client = await getClient();
      const qs = buildQueryString(params ?? {});
      return client.get<ListResponse<AdCampaignRow>>(`/ad-campaigns${qs}`);
    },
  });
}

export function useCreateWeldAdsAccount() {
  const { getClient } = useAppApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: CreateAdAccountInput) => {
      const client = await getClient();
      const res = await client.post<DataResponse<AdAccount>>('/ad-accounts', input);
      return res.data;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: weldadsKeys.all });
    },
  });
}

/** Removes an account and its campaigns. */
export function useDeleteWeldAdsAccount() {
  const { getClient } = useAppApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (accountId: string) => {
      const client = await getClient();
      await client.delete(`/ad-accounts/${accountId}`);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: weldadsKeys.all });
    },
  });
}

export function useUpdateWeldAdsAccount() {
  const { getClient } = useAppApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { id: string; isSelected: boolean }) => {
      const client = await getClient();
      const res = await client.patch<DataResponse<AdAccount>>(`/ad-accounts/${input.id}`, {
        isSelected: input.isSelected,
      });
      return res.data;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: weldadsKeys.all });
    },
  });
}

export function useDeleteWeldAdsConnection() {
  const { getClient } = useAppApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (connectionId: string) => {
      const client = await getClient();
      await client.delete(`/ad-connections/${connectionId}`);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: weldadsKeys.all });
    },
  });
}

export type AdCampaignObjective =
  | 'OUTCOME_TRAFFIC'
  | 'OUTCOME_SALES'
  | 'OUTCOME_LEADS'
  | 'OUTCOME_AWARENESS'
  | 'OUTCOME_ENGAGEMENT'
  | 'OUTCOME_APP_PROMOTION';

export type AdCampaignStatus = 'ACTIVE' | 'PAUSED';

export interface CreateAdCampaignInput {
  adAccountId: string;
  name: string;
  objective: AdCampaignObjective;
  status?: AdCampaignStatus;
  dailyBudget?: number;
  lifetimeBudget?: number;
}

export interface UpdateAdCampaignInput {
  name?: string;
  objective?: AdCampaignObjective;
  status?: AdCampaignStatus;
  /** `null` takes the budget away; the campaign keeps at least one. */
  dailyBudget?: number | null;
  lifetimeBudget?: number | null;
}

export function useCreateWeldAdsCampaign() {
  const { getClient } = useAppApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: CreateAdCampaignInput) => {
      const client = await getClient();
      const res = await client.post<DataResponse<AdCampaignRow>>('/ad-campaigns', input);
      return res.data;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: weldadsKeys.all });
    },
  });
}

export function useUpdateWeldAdsCampaign() {
  const { getClient } = useAppApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { id: string } & UpdateAdCampaignInput) => {
      const client = await getClient();
      const { id, ...body } = input;
      const res = await client.patch<DataResponse<AdCampaignRow>>(`/ad-campaigns/${id}`, body);
      return res.data;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: weldadsKeys.all });
    },
  });
}
