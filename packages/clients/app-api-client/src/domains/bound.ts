/**
 * App-API WeldBound domain client: `/api/bound/*` (marketing email).
 *
 * Paths are relative to the client base like the other domain files. The
 * portal's public routes (`/public/bound/*`) are not here: they need no
 * session and are called by `apps/web/bound-portal`.
 */

import type { ClientApi, DataResponse, ListResponse } from '../types';
import { buildQueryString } from '../types';
import type {
  AddBoundDomainInput,
  AddBoundImportRowsInput,
  AddBoundSubscriptionInput,
  BoundAsset,
  BoundAudienceCount,
  BoundAudienceCountInput,
  BoundCampaign,
  BoundChecks,
  BoundContact,
  BoundContactDetail,
  BoundDomain,
  BoundImport,
  BoundImportRowsResult,
  BoundOverview,
  BoundPublishableKey,
  BoundRenderResult,
  BoundReport,
  BoundSend,
  BoundSendingStatus,
  BoundSettings,
  BoundStarterTemplate,
  BoundSuppression,
  BoundTemplate,
  BoundTopic,
  CreateBoundCampaignInput,
  CreateBoundContactInput,
  CreateBoundImportInput,
  CreateBoundPublishableKeyInput,
  CreateBoundSuppressionInput,
  CreateBoundTemplateInput,
  CreateBoundTopicInput,
  ListBoundCampaignsQuery,
  ListBoundContactsQuery,
  ListBoundRecipientsQuery,
  ListBoundTemplatesQuery,
  RenderBoundDocumentInput,
  ScheduleBoundCampaignInput,
  SendBoundTestInput,
  UpdateBoundCampaignInput,
  UpdateBoundSettingsInput,
  UpdateBoundTemplateInput,
  UpdateBoundTopicInput,
} from '../schemas/bound';

const base = '/bound';

export function createBoundApi(api: ClientApi) {
  return {
    // ── Overview, settings, sending status ─────────────────────────────
    overview(): Promise<DataResponse<BoundOverview>> {
      return api.get(`${base}/overview`);
    },
    /** Creates the settings row and the default "Newsletter" topic when missing. */
    getSettings(): Promise<DataResponse<BoundSettings>> {
      return api.get(`${base}/settings`);
    },
    updateSettings(input: UpdateBoundSettingsInput): Promise<DataResponse<BoundSettings>> {
      return api.put(`${base}/settings`, input);
    },
    sending(): Promise<DataResponse<BoundSendingStatus>> {
      return api.get(`${base}/sending`);
    },

    // ── Topics ─────────────────────────────────────────────────────────
    listTopics(): Promise<ListResponse<BoundTopic>> {
      return api.get(`${base}/topics`);
    },
    createTopic(input: CreateBoundTopicInput): Promise<DataResponse<BoundTopic>> {
      return api.post(`${base}/topics`, input);
    },
    updateTopic(id: string, input: UpdateBoundTopicInput): Promise<DataResponse<BoundTopic>> {
      return api.patch(`${base}/topics/${id}`, input);
    },
    /** Archives the topic; 409 for the default topic. */
    deleteTopic(id: string): Promise<void> {
      return api.delete(`${base}/topics/${id}`);
    },

    // ── Contacts and subscriptions ─────────────────────────────────────
    listContacts(params: Partial<ListBoundContactsQuery> = {}): Promise<ListResponse<BoundContact>> {
      return api.get(`${base}/contacts${buildQueryString(params)}`);
    },
    getContact(personId: string): Promise<DataResponse<BoundContactDetail>> {
      return api.get(`${base}/contacts/${personId}`);
    },
    createContact(input: CreateBoundContactInput): Promise<DataResponse<BoundContact>> {
      return api.post(`${base}/contacts`, input);
    },
    addSubscription(personId: string, input: AddBoundSubscriptionInput): Promise<DataResponse<BoundContact>> {
      return api.post(`${base}/contacts/${personId}/subscriptions`, input);
    },
    /** A member unsubscribes the contact from one topic. */
    removeSubscription(personId: string, topicId: string): Promise<DataResponse<BoundContact>> {
      return api.delete(`${base}/contacts/${personId}/subscriptions/${topicId}`);
    },
    /** Deletes subscriptions, sends and events; keeps a hashed suppression. Cannot be undone. */
    eraseContact(personId: string): Promise<void> {
      return api.post(`${base}/contacts/${personId}/erase`, {});
    },

    // ── Imports ────────────────────────────────────────────────────────
    listImports(params: { cursor?: string; limit?: number } = {}): Promise<ListResponse<BoundImport>> {
      return api.get(`${base}/imports${buildQueryString(params)}`);
    },
    getImport(id: string): Promise<DataResponse<BoundImport>> {
      return api.get(`${base}/imports/${id}`);
    },
    createImport(input: CreateBoundImportInput): Promise<DataResponse<BoundImport>> {
      return api.post(`${base}/imports`, input);
    },
    /** At most 1000 rows per call; the browser parses the CSV. */
    addImportRows(id: string, input: AddBoundImportRowsInput): Promise<DataResponse<BoundImportRowsResult>> {
      return api.post(`${base}/imports/${id}/rows`, input);
    },
    completeImport(id: string): Promise<DataResponse<BoundImport>> {
      return api.post(`${base}/imports/${id}/complete`, {});
    },

    // ── Suppressions ───────────────────────────────────────────────────
    listSuppressions(params: { cursor?: string; limit?: number } = {}): Promise<ListResponse<BoundSuppression>> {
      return api.get(`${base}/suppressions${buildQueryString(params)}`);
    },
    createSuppression(input: CreateBoundSuppressionInput): Promise<DataResponse<BoundSuppression>> {
      return api.post(`${base}/suppressions`, input);
    },
    deleteSuppression(id: string): Promise<void> {
      return api.delete(`${base}/suppressions/${id}`);
    },

    // ── Templates, render, assets ──────────────────────────────────────
    listTemplates(params: Partial<ListBoundTemplatesQuery> = {}): Promise<ListResponse<BoundTemplate>> {
      return api.get(`${base}/templates${buildQueryString(params)}`);
    },
    listStarterTemplates(): Promise<ListResponse<BoundStarterTemplate>> {
      return api.get(`${base}/templates/starters`);
    },
    createTemplate(input: CreateBoundTemplateInput): Promise<DataResponse<BoundTemplate>> {
      return api.post(`${base}/templates`, input);
    },
    getTemplate(id: string): Promise<DataResponse<BoundTemplate>> {
      return api.get(`${base}/templates/${id}`);
    },
    updateTemplate(id: string, input: UpdateBoundTemplateInput): Promise<DataResponse<BoundTemplate>> {
      return api.patch(`${base}/templates/${id}`, input);
    },
    deleteTemplate(id: string): Promise<void> {
      return api.delete(`${base}/templates/${id}`);
    },
    /** Preview with sample or the person's merge values; tracking off, footer links point to `#`. */
    render(input: RenderBoundDocumentInput): Promise<DataResponse<BoundRenderResult>> {
      return api.post(`${base}/render`, input);
    },
    /** Image up to 5 MB; returns a public URL on the link domain. */
    uploadAsset(file: File): Promise<DataResponse<BoundAsset>> {
      const form = new FormData();
      form.append('file', file);
      return api.postForm(`${base}/assets`, form);
    },

    // ── Campaigns ──────────────────────────────────────────────────────
    listCampaigns(params: Partial<ListBoundCampaignsQuery> = {}): Promise<ListResponse<BoundCampaign>> {
      return api.get(`${base}/campaigns${buildQueryString(params)}`);
    },
    createCampaign(input: CreateBoundCampaignInput): Promise<DataResponse<BoundCampaign>> {
      return api.post(`${base}/campaigns`, input);
    },
    getCampaign(id: string): Promise<DataResponse<BoundCampaign>> {
      return api.get(`${base}/campaigns/${id}`);
    },
    /** Only in `draft` or `paused` (paused: subject and content cannot change). */
    updateCampaign(id: string, input: UpdateBoundCampaignInput): Promise<DataResponse<BoundCampaign>> {
      return api.patch(`${base}/campaigns/${id}`, input);
    },
    /** 409 while `sending` or `paused`. */
    deleteCampaign(id: string): Promise<void> {
      return api.delete(`${base}/campaigns/${id}`);
    },
    duplicateCampaign(id: string): Promise<DataResponse<BoundCampaign>> {
      return api.post(`${base}/campaigns/${id}/duplicate`, {});
    },
    audienceCount(input: BoundAudienceCountInput): Promise<DataResponse<BoundAudienceCount>> {
      return api.post(`${base}/campaigns/audience-count`, input);
    },
    campaignChecks(id: string): Promise<DataResponse<BoundChecks>> {
      return api.get(`${base}/campaigns/${id}/checks`);
    },
    /** Up to 5 workspace members; not counted. */
    sendTest(id: string, input: SendBoundTestInput): Promise<void> {
      return api.post(`${base}/campaigns/${id}/test`, input);
    },
    /** 422 `CHECKS_FAILED` (details: the failing checks) when a check fails. */
    scheduleCampaign(id: string, input: ScheduleBoundCampaignInput = {}): Promise<DataResponse<BoundCampaign>> {
      return api.post(`${base}/campaigns/${id}/schedule`, input);
    },
    unscheduleCampaign(id: string): Promise<DataResponse<BoundCampaign>> {
      return api.post(`${base}/campaigns/${id}/unschedule`, {});
    },
    pauseCampaign(id: string): Promise<DataResponse<BoundCampaign>> {
      return api.post(`${base}/campaigns/${id}/pause`, {});
    },
    resumeCampaign(id: string): Promise<DataResponse<BoundCampaign>> {
      return api.post(`${base}/campaigns/${id}/resume`, {});
    },
    cancelCampaign(id: string): Promise<DataResponse<BoundCampaign>> {
      return api.post(`${base}/campaigns/${id}/cancel`, {});
    },
    campaignReport(id: string): Promise<DataResponse<BoundReport>> {
      return api.get(`${base}/campaigns/${id}/report`);
    },
    listRecipients(id: string, params: Partial<ListBoundRecipientsQuery> = {}): Promise<ListResponse<BoundSend>> {
      return api.get(`${base}/campaigns/${id}/recipients${buildQueryString(params)}`);
    },

    // ── Sending domains ────────────────────────────────────────────────
    listDomains(): Promise<ListResponse<BoundDomain>> {
      return api.get(`${base}/domains`);
    },
    addDomain(input: AddBoundDomainInput): Promise<DataResponse<BoundDomain>> {
      return api.post(`${base}/domains`, input);
    },
    verifyDomain(id: string): Promise<DataResponse<BoundDomain>> {
      return api.post(`${base}/domains/${id}/verify`, {});
    },
    /** Registers the domain with the MTA for the marketing pool. */
    enableDomain(id: string): Promise<DataResponse<BoundDomain>> {
      return api.post(`${base}/domains/${id}/enable`, {});
    },

    // ── Publishable keys (signup forms) ────────────────────────────────
    listKeys(): Promise<ListResponse<BoundPublishableKey>> {
      return api.get(`${base}/keys`);
    },
    createKey(input: CreateBoundPublishableKeyInput): Promise<DataResponse<BoundPublishableKey>> {
      return api.post(`${base}/keys`, input);
    },
    deleteKey(id: string): Promise<void> {
      return api.delete(`${base}/keys/${id}`);
    },
  };
}

export type BoundApi = ReturnType<typeof createBoundApi>;
