/**
 * App-API WeldPanel ↔ WeldCRM client (ADR PANEL-017, `rust/modules/panel`):
 * a tracked user's or group's WeldCRM record, linking and turning matches
 * down, and the activity of a WeldCRM person's users and a company's groups.
 * Shapes: `schemas/weldpanel-crm-links.ts`.
 */

import { buildQueryString } from '../types';
import type { ClientApi, DataResponse } from '../types';
import type {
  PanelCrmCompanyActivityDto,
  PanelCrmCompanyActivityParams,
  PanelCrmLinkInput,
  PanelCrmPersonActivityDto,
  PanelCrmPersonUsageDto,
  PanelCrmPersonUsageParams,
  PanelCrmProfileLinkDto,
  PanelCrmProfileParams,
} from '../schemas/weldpanel-crm-links';

const base = '/panel/crm-links';

export function createWeldPanelCrmLinksApi(api: ClientApi) {
  return {
    /** The profile's WeldCRM record, how it was found, and a turned-down match. */
    getProfileLink(params: PanelCrmProfileParams): Promise<DataResponse<PanelCrmProfileLinkDto>> {
      return api.get(`${base}/profile${buildQueryString({ ...params })}`);
    },
    /** Links the profile to a WeldCRM person (a user) or company (a group), replacing what was there. */
    linkProfile(input: PanelCrmLinkInput): Promise<DataResponse<PanelCrmProfileLinkDto>> {
      return api.put(`${base}/profile`, input);
    },
    /** Turns down the automatic match `crmId`: the profile then has no record, or another match. */
    rejectMatch(input: PanelCrmLinkInput): Promise<DataResponse<PanelCrmProfileLinkDto>> {
      return api.post(`${base}/profile/reject`, input);
    },
    /** Removes the link or the rejection; the automatic match applies again. */
    clearProfileLink(params: PanelCrmProfileParams): Promise<void> {
      return api.delete(`${base}/profile${buildQueryString({ ...params })}`);
    },
    /** A WeldCRM person's tracked users, with recent events and recordings, in every project. */
    personActivity(crmPersonId: string): Promise<DataResponse<PanelCrmPersonActivityDto>> {
      return api.get(`${base}/people/${encodeURIComponent(crmPersonId)}`);
    },
    /** What a WeldCRM person's tracked users did per day, their pages, events and visits, in every project. */
    personUsage(crmPersonId: string, params: PanelCrmPersonUsageParams = {}): Promise<DataResponse<PanelCrmPersonUsageDto>> {
      return api.get(`${base}/people/${encodeURIComponent(crmPersonId)}/usage${buildQueryString({ ...params })}`);
    },
    /** A WeldCRM company's groups, with their activity and members, in every project. */
    companyActivity(crmCompanyId: string, params: PanelCrmCompanyActivityParams = {}): Promise<DataResponse<PanelCrmCompanyActivityDto>> {
      return api.get(`${base}/companies/${encodeURIComponent(crmCompanyId)}${buildQueryString({ ...params })}`);
    },
  };
}

export type WeldPanelCrmLinksApi = ReturnType<typeof createWeldPanelCrmLinksApi>;
