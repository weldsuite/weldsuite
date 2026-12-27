/**
 * WeldPanel ↔ WeldCRM (ADR PANEL-017): a tracked user's or group's WeldCRM
 * record, linking it by hand or turning its automatic match down, and the
 * other way round the activity of a WeldCRM person's users and a company's
 * groups.
 *
 * Keys build on `weldpanelKeys.all`, so refreshing WeldPanel after an erasure
 * also refreshes these. A change refetches every link query (one profile can
 * show on a WeldCRM person, a company and its own panel) and the group
 * profiles, whose `crmCompany` follows the link.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PanelCrmLinkInput, PanelCrmProfileParams } from '@weldsuite/app-api-client/schemas/weldpanel-crm-links';
import { useAppApi } from '@/lib/api/use-app-api';
import { getBrowserTimezone } from '@/lib/timezones';
import { weldpanelAnalysisKeys } from './use-weldpanel-analysis-queries';
import { QUERY_STALE_MS, weldpanelKeys } from './use-weldpanel-queries';

export const weldpanelCrmLinkKeys = {
  all: () => [...weldpanelKeys.all, 'crm-links'] as const,
  profile: (params: PanelCrmProfileParams) =>
    [...weldpanelCrmLinkKeys.all(), 'profile', params.projectId, params.kind, params.groupType ?? '', params.key] as const,
  person: (crmPersonId: string) => [...weldpanelCrmLinkKeys.all(), 'person', crmPersonId] as const,
  personUsage: (crmPersonId: string, timezone: string) => [...weldpanelCrmLinkKeys.all(), 'person-usage', crmPersonId, timezone] as const,
  company: (crmCompanyId: string, days: number) => [...weldpanelCrmLinkKeys.all(), 'company', crmCompanyId, days] as const,
};

/** The profile's WeldCRM record, how it was found, and a turned-down match. */
export function useWeldPanelCrmProfileLink(params: PanelCrmProfileParams, enabled = true) {
  const { weldpanelCrmLinks } = useAppApi();
  return useQuery({
    queryKey: weldpanelCrmLinkKeys.profile(params),
    queryFn: () => weldpanelCrmLinks.getProfileLink(params),
    select: (res) => res.data,
    enabled: enabled && params.projectId !== '' && params.key !== '',
    staleTime: QUERY_STALE_MS,
    meta: { persist: false },
  });
}

/** What a link change can show up in: every link query and the group profiles. */
function useRefreshLinks() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: weldpanelCrmLinkKeys.all() });
    void queryClient.invalidateQueries({ queryKey: [...weldpanelAnalysisKeys.groups(), 'profile'] });
  };
}

/** Links the profile to a WeldCRM person (a user) or company (a group). */
export function useLinkWeldPanelProfile() {
  const { weldpanelCrmLinks } = useAppApi();
  const refresh = useRefreshLinks();
  return useMutation({
    mutationFn: (input: PanelCrmLinkInput) => weldpanelCrmLinks.linkProfile(input),
    onSuccess: refresh,
  });
}

/** Turns the profile's automatic match down ("not this one"). */
export function useRejectWeldPanelMatch() {
  const { weldpanelCrmLinks } = useAppApi();
  const refresh = useRefreshLinks();
  return useMutation({
    mutationFn: (input: PanelCrmLinkInput) => weldpanelCrmLinks.rejectMatch(input),
    onSuccess: refresh,
  });
}

/** Removes the profile's link or rejection: the automatic match applies again. */
export function useClearWeldPanelProfileLink() {
  const { weldpanelCrmLinks } = useAppApi();
  const refresh = useRefreshLinks();
  return useMutation({
    mutationFn: (params: PanelCrmProfileParams) => weldpanelCrmLinks.clearProfileLink(params),
    onSuccess: refresh,
  });
}

/** A WeldCRM person's tracked users, with recent events and recordings. */
export function useWeldPanelCrmPersonActivity(crmPersonId: string, enabled = true) {
  const { weldpanelCrmLinks } = useAppApi();
  return useQuery({
    queryKey: weldpanelCrmLinkKeys.person(crmPersonId),
    queryFn: () => weldpanelCrmLinks.personActivity(crmPersonId),
    select: (res) => res.data,
    enabled: enabled && crmPersonId !== '',
    staleTime: QUERY_STALE_MS,
    meta: { persist: false },
  });
}

/** What a WeldCRM person's tracked users did per day, in the viewer's time zone. */
export function useWeldPanelCrmPersonUsage(crmPersonId: string, enabled = true) {
  const { weldpanelCrmLinks } = useAppApi();
  const timezone = getBrowserTimezone();
  return useQuery({
    queryKey: weldpanelCrmLinkKeys.personUsage(crmPersonId, timezone),
    queryFn: () => weldpanelCrmLinks.personUsage(crmPersonId, { timezone }),
    select: (res) => res.data,
    enabled: enabled && crmPersonId !== '',
    staleTime: QUERY_STALE_MS,
    meta: { persist: false },
  });
}

/** A WeldCRM company's groups, with their activity over the last `days` days. */
export function useWeldPanelCrmCompanyActivity(crmCompanyId: string, days = 30, enabled = true) {
  const { weldpanelCrmLinks } = useAppApi();
  return useQuery({
    queryKey: weldpanelCrmLinkKeys.company(crmCompanyId, days),
    queryFn: () => weldpanelCrmLinks.companyActivity(crmCompanyId, { days }),
    select: (res) => res.data,
    enabled: enabled && crmCompanyId !== '',
    staleTime: QUERY_STALE_MS,
    meta: { persist: false },
  });
}
