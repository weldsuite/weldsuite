/**
 * Hook for the App API client.
 *
 * Returns typed object-based domain APIs (customers, …) backed by the new
 * app-api worker — the long-term home for all first-party API work,
 * superseding core-api and api-worker.
 */

import { useAuth } from '@/lib/auth';
import { useRef, useCallback, useMemo } from 'react';
import { createClientApi } from '@weldsuite/api-client/client';
import type { ClientApi } from '@weldsuite/api-client/types';
import { createTeamMembersApi } from '@weldsuite/core-api-client/domains/team-members';
import { createTasksApi } from '@weldsuite/app-api-client/domains/tasks';
import { createProjectsApi } from '@weldsuite/app-api-client/domains/projects';
import { createProjectControlApi } from '@weldsuite/app-api-client/domains/project-control';
import { createFlowApprovalsApi } from '@weldsuite/app-api-client/domains/flow-approvals';
import { createProjectGovernanceApi } from '@weldsuite/app-api-client/domains/project-governance';
import { createProjectScheduleApi } from '@weldsuite/app-api-client/domains/project-schedule';
import { createProjectReportingApi } from '@weldsuite/app-api-client/domains/project-reporting';
import { createProjectFinanceApi } from '@weldsuite/app-api-client/domains/project-finance';
import { createProjectClosingApi } from '@weldsuite/app-api-client/domains/project-closing';
import { createFlowAgileApi } from '@weldsuite/app-api-client/domains/flow-agile';
import { createFlowPortfolioApi } from '@weldsuite/app-api-client/domains/flow-portfolio';
import { createTicketsApi } from '@weldsuite/app-api-client/domains/tickets';
import { createCompaniesApi } from '@weldsuite/app-api-client/domains/companies';
import { createObjectTemplatesApi } from '@weldsuite/app-api-client/domains/object-templates';
import { createTaskCommentsApi } from '@weldsuite/core-api-client/domains/task-comments';
import { createSlasApi } from '@weldsuite/core-api-client/domains/slas';
import { createAuditLogStreamsApi } from '@weldsuite/core-api-client/domains/audit-log-streams';
import { createAssetSourcesApi } from '@weldsuite/core-api-client/domains/asset-sources';
import { createProjectLabelsApi } from '@weldsuite/core-api-client/domains/project-labels';
import { createProjectMembersApi } from '@weldsuite/core-api-client/domains/project-members';
import { createGithubApi } from '@weldsuite/core-api-client/domains/github';
import { createDomainsApi } from '@weldsuite/core-api-client/domains/domains';
import { createDnsZonesApi } from '@weldsuite/core-api-client/domains/dns-zones';
import { createDnsRecordsApi } from '@weldsuite/core-api-client/domains/dns-records';
import { createDomainTransfersApi } from '@weldsuite/core-api-client/domains/domain-transfers';
import { createDomainForwardsApi } from '@weldsuite/core-api-client/domains/domain-forwards';
import { createEmailForwardsApi } from '@weldsuite/core-api-client/domains/email-forwards';
import { createFilesApi } from '@weldsuite/core-api-client/domains/files';
import { createFoldersApi } from '@weldsuite/core-api-client/domains/folders';
import { createStorageApi } from '@weldsuite/core-api-client/domains/storage';
import { createDriveApi } from '@weldsuite/core-api-client/domains/drive';
import { createMailAccountsApi } from '@weldsuite/app-api-client/domains/mail-accounts';
import { createMailMessagesApi } from '@weldsuite/app-api-client/domains/mail-messages';
import { createMailLabelsApi } from '@weldsuite/app-api-client/domains/mail-labels';
import { createMailDraftsApi } from '@weldsuite/app-api-client/domains/mail-drafts';
import { createMailAttachmentsApi } from '@weldsuite/app-api-client/domains/mail-attachments';
import { createMailFoldersApi } from '@weldsuite/app-api-client/domains/mail-folders';
import { createMailTemplatesApi } from '@weldsuite/app-api-client/domains/mail-templates';
import { createMailSignaturesApi } from '@weldsuite/app-api-client/domains/mail-signatures';
import { createMailGroupsApi } from '@weldsuite/app-api-client/domains/mail-groups';
import { createMailRulesApi } from '@weldsuite/app-api-client/domains/mail-rules';
import { createMailDomainsApi } from '@weldsuite/app-api-client/domains/mail-domains';
import { createMailScheduledApi } from '@weldsuite/app-api-client/domains/mail-scheduled';
import { createMailFollowUpsApi } from '@weldsuite/app-api-client/domains/mail-follow-ups';
import { createMailSnoozeApi } from '@weldsuite/app-api-client/domains/mail-snooze';
import { createMailSubscriptionsApi } from '@weldsuite/app-api-client/domains/mail-subscriptions';
import { createMailSyncApi } from '@weldsuite/app-api-client/domains/mail-sync';
import { createMailThreadsApi } from '@weldsuite/app-api-client/domains/mail-threads';
import { createMailWeldMailApi } from '@weldsuite/app-api-client/domains/mail-weldmail';
import { createMailSecurityApi } from '@weldsuite/app-api-client/domains/mail-security';
import { createMailSendingApi } from '@weldsuite/app-api-client/domains/mail-sending';
import { createMailAiApi } from '@weldsuite/app-api-client/domains/mail-ai';
import { createAiApi } from '@weldsuite/app-api-client/domains/ai';
import { createAiSettingsApi } from '@weldsuite/app-api-client/domains/ai-settings';
import { createOutsideEuServicesApi } from '@weldsuite/app-api-client/domains/outside-eu-services';
import { createMcpWorkspaceSelectionsApi } from '@weldsuite/app-api-client/domains/mcp-workspace-selections';
import { createCrmSettingsApi } from '@weldsuite/app-api-client/domains/crm-settings';
import { createCrmSignalsApi } from '@weldsuite/app-api-client/domains/crm-signals';
import { createMeetingSettingsApi } from '@weldsuite/app-api-client/domains/meeting-settings';
import { createWmsSuppliersApi } from '@weldsuite/app-api-client/domains/wms-suppliers';
import { createProductSuppliersApi } from '@weldsuite/app-api-client/domains/product-suppliers';
import { createPurchaseOrdersApi } from '@weldsuite/app-api-client/domains/purchase-orders';
import { createReplenishmentApi } from '@weldsuite/app-api-client/domains/replenishment';
import { createStashAssistantApi } from '@weldsuite/app-api-client/domains/stash-assistant';
import { createKnowAssistantApi } from '@weldsuite/app-api-client/domains/know-assistant';
import { createCommerceAssistantApi } from '@weldsuite/app-api-client/domains/commerce-assistant';
import { createShippingApi } from '@weldsuite/app-api-client/domains/shipping';
import { createFeatureFlagsApi } from '@weldsuite/app-api-client/domains/feature-flags';
import { createWeldAgentApi } from '@weldsuite/app-api-client/domains/weldagent';
import { createWeldAgentParityApi } from '@weldsuite/app-api-client/domains/weldagent-parity';
import { createWorkspaceAgentsApi } from '@weldsuite/app-api-client/domains/workspace-agents';
import { createSocialApi } from '@weldsuite/app-api-client/domains/social';
import { createAccountApi } from '@weldsuite/app-api-client/domains/account';
import { createWorkspaceSettingsApi } from '@weldsuite/app-api-client/domains/workspace-settings';
import { createNotificationsApi } from '@weldsuite/app-api-client/domains/notifications';
import { createSearchApi } from '@weldsuite/app-api-client/domains/search';
import { createAccessRequestsApi } from '@weldsuite/app-api-client/domains/access-requests';
import { createPartnersApi } from '@weldsuite/app-api-client/domains/partners';
import { createWeldPassApi } from '@weldsuite/app-api-client/domains/weldpass';
import { createWeldPassPasswordsApi } from '@weldsuite/app-api-client/domains/weldpass-passwords';
import { createWeldPassDevicesApi } from '@weldsuite/app-api-client/domains/weldpass-devices';
import { createWeldHrApi } from '@weldsuite/app-api-client/domains/weldhr';
import { createBoundApi } from '@weldsuite/app-api-client/domains/bound';
import { createReachApi } from '@weldsuite/app-api-client/domains/reach';
import { createSheetsApi } from '@weldsuite/app-api-client/domains/sheets';
import { createLiveBlocksApi } from '@weldsuite/app-api-client/domains/live-blocks';
import { createDocsApi } from '@weldsuite/app-api-client/domains/docs';
import { createBoardsApi } from '@weldsuite/app-api-client/domains/boards';
import { createPhotosApi } from '@weldsuite/app-api-client/domains/photos';
import { createVpnApi } from '@weldsuite/app-api-client/domains/vpn';
import { createBrandKitApi, createPresentationsApi } from '@weldsuite/app-api-client/domains/presentations';
import { createWeldSignApi } from '@weldsuite/app-api-client/domains/weldsign';
import { createWeldPanelApi } from '@weldsuite/app-api-client/domains/weldpanel';
import { createWeldPanelAnalysisApi } from '@weldsuite/app-api-client/domains/weldpanel-analysis';
import { createWeldPanelCollabApi } from '@weldsuite/app-api-client/domains/weldpanel-collab';
import { createWeldPanelGroupsApi } from '@weldsuite/app-api-client/domains/weldpanel-groups';
import { createWeldPanelCrmLinksApi } from '@weldsuite/app-api-client/domains/weldpanel-crm-links';
import { createWeldPanelMonitorApi } from '@weldsuite/app-api-client/domains/weldpanel-monitor';
import { createWeldFormsApi } from '@weldsuite/app-api-client/domains/weldforms';
import { createWeldMergeApi } from '@weldsuite/app-api-client/domains/weldmerge';
import { createAppAccessApi } from '@weldsuite/app-api-client/domains/app-access';
import { createSsoApi } from '@weldsuite/app-api-client/domains/sso';
import { createLegalEntitiesApi } from '@weldsuite/app-api-client/domains/legal-entities';
import { createWeldHrPayrollApi } from '@weldsuite/app-api-client/domains/weldhr-payroll';
import { createMeetingSessionsApi } from '@weldsuite/app-api-client/domains/meeting-sessions';
import { createWeldmeetRecordingsApi } from '@weldsuite/app-api-client/domains/weldmeet-recordings';
import { getAppApiUrl } from '@/lib/api/public-env';
import { confirmStepUp } from '@/lib/api/step-up';
import { hrLegalEntityHeaders } from '@/lib/api/legal-entity-scope';
import { usePreviewMode } from '@/contexts/preview-mode-context';
import { withWeldPanelSampleData } from '@/lib/dev/weldpanel-sample';

/**
 * A token-aware ClientApi getter, cached and only recreated when the token
 * changes. `getExtraHeaders` adds request headers (read per request).
 */
function useClientGetter(getExtraHeaders?: () => Record<string, string>) {
  const { getToken } = useAuth();
  // Preview routes have no Clerk session; a placeholder token lets requests
  // go out so fixtures can answer them (see contexts/preview-mode-context).
  const previewToken = usePreviewMode()?.token;
  const clientRef = useRef<ClientApi | null>(null);
  const tokenRef = useRef<string | null>(null);

  return useCallback(async () => {
    const token = previewToken ?? (await getToken());
    if (token !== tokenRef.current || !clientRef.current) {
      tokenRef.current = token;
      clientRef.current = createClientApi({
        // Read per request (the provider caches it): a request sent again
        // after a step-up must carry the new sign-in's token.
        getToken: async () => previewToken ?? (await getToken()),
        baseUrl: getAppApiUrl,
        getExtraHeaders,
        onStepUp: confirmStepUp,
      });
    }
    return clientRef.current;
  }, [getToken, previewToken, getExtraHeaders]);
}

/** A ClientApi that resolves its real client on first use (so the token is fresh per request). */
function lazyClientFrom(getClient: () => Promise<ClientApi>): ClientApi {
  const handler = (method: keyof ClientApi) =>
    async (...args: unknown[]) => {
      const client = await getClient();
      return (client[method] as (...a: unknown[]) => unknown)(...args);
    };

  return {
    get: handler('get'),
    getRaw: handler('getRaw'),
    post: handler('post'),
    put: handler('put'),
    patch: handler('patch'),
    delete: handler('delete'),
    postForm: handler('postForm'),
    postBinary: handler('postBinary'),
  } as ClientApi;
}

/**
 * Returns a token-aware ClientApi instance pointing at the app-api worker.
 * Cached and only recreated when the token changes.
 */
export function useAppApiClient() {
  const getClient = useClientGetter();
  return { getClient };
}

/**
 * Returns typed domain APIs for the app-api.
 *
 * Add new object domains here as their endpoints land in `apps/workers/app-api`.
 */
export function useAppApi() {
  const { getClient } = useAppApiClient();
  // WeldHR requests also carry the selected legal entity (X-Legal-Entity-Id); nothing else does.
  const getHrClient = useClientGetter(hrLegalEntityHeaders);

  const lazyClient = useMemo<ClientApi>(() => lazyClientFrom(getClient), [getClient]);
  const hrClient = useMemo<ClientApi>(() => lazyClientFrom(getHrClient), [getHrClient]);
  // In a dev build with VITE_WELDPANEL_SAMPLE_DATA=true, WeldPanel answers from sample data (lib/dev/weldpanel-sample).
  const panelClient = useMemo<ClientApi>(() => withWeldPanelSampleData(lazyClient), [lazyClient]);

  return useMemo(
    () => ({
      teamMembers: createTeamMembersApi(lazyClient),
      tasks: createTasksApi(lazyClient),
      projects: createProjectsApi(lazyClient),
      // WeldFlow project control: the RAID log and its links (flow-api).
      projectControl: createProjectControlApi(lazyClient),
      // WeldFlow project management (flow-api): approvals, governance, schedule,
      // reporting, finance, closing and the portfolio.
      flowApprovals: createFlowApprovalsApi(lazyClient),
      projectGovernance: createProjectGovernanceApi(lazyClient),
      projectSchedule: createProjectScheduleApi(lazyClient),
      projectReporting: createProjectReportingApi(lazyClient),
      projectFinance: createProjectFinanceApi(lazyClient),
      projectClosing: createProjectClosingApi(lazyClient),
      // WeldFlow agile delivery (Rust only): sprints, epics, delivery approach, retros.
      flowAgile: createFlowAgileApi(lazyClient),
      flowPortfolio: createFlowPortfolioApi(lazyClient),
      tickets: createTicketsApi(lazyClient),
      companies: createCompaniesApi(lazyClient),
      objectTemplates: createObjectTemplatesApi(lazyClient),
      taskComments: createTaskCommentsApi(lazyClient),
      slas: createSlasApi(lazyClient),
      auditLogStreams: createAuditLogStreamsApi(lazyClient),
      assetSources: createAssetSourcesApi(lazyClient),
      projectLabels: createProjectLabelsApi(lazyClient),
      projectMembers: createProjectMembersApi(lazyClient),
      github: createGithubApi(lazyClient),
      domains: createDomainsApi(lazyClient),
      dnsZones: createDnsZonesApi(lazyClient),
      dnsRecords: createDnsRecordsApi(lazyClient),
      domainTransfers: createDomainTransfersApi(lazyClient),
      domainForwards: createDomainForwardsApi(lazyClient),
      emailForwards: createEmailForwardsApi(lazyClient),
      files: createFilesApi(lazyClient),
      folders: createFoldersApi(lazyClient),
      storage: createStorageApi(lazyClient),
      drive: createDriveApi(lazyClient),

      // WeldMail — one entry per route group on apps/workers/app-api.
      mailAccounts: createMailAccountsApi(lazyClient),
      mailMessages: createMailMessagesApi(lazyClient),
      mailLabels: createMailLabelsApi(lazyClient),
      mailDrafts: createMailDraftsApi(lazyClient),
      mailAttachments: createMailAttachmentsApi(lazyClient),
      mailFolders: createMailFoldersApi(lazyClient),
      mailTemplates: createMailTemplatesApi(lazyClient),
      mailSignatures: createMailSignaturesApi(lazyClient),
      mailGroups: createMailGroupsApi(lazyClient),
      mailRules: createMailRulesApi(lazyClient),
      mailDomains: createMailDomainsApi(lazyClient),
      mailScheduled: createMailScheduledApi(lazyClient),
      mailFollowUps: createMailFollowUpsApi(lazyClient),
      mailSnooze: createMailSnoozeApi(lazyClient),
      mailSubscriptions: createMailSubscriptionsApi(lazyClient),
      mailSync: createMailSyncApi(lazyClient),
      mailThreads: createMailThreadsApi(lazyClient),
      mailWeldMail: createMailWeldMailApi(lazyClient),
      mailSecurity: createMailSecurityApi(lazyClient),
      mailSending: createMailSendingApi(lazyClient),
      mailAi: createMailAiApi(lazyClient),
      wmsSuppliers: createWmsSuppliersApi(lazyClient),
      // WeldStash purchasing and replenishment (the last two are served by the Rust backend only).
      purchaseOrders: createPurchaseOrdersApi(lazyClient),
      productSuppliers: createProductSuppliersApi(lazyClient),
      replenishment: createReplenishmentApi(lazyClient),
      stashAssistant: createStashAssistantApi(lazyClient),
      knowAssistant: createKnowAssistantApi(lazyClient),
      commerceAssistant: createCommerceAssistantApi(lazyClient),
      // WeldStash carrier shipping (Rust backend only).
      shipping: createShippingApi(lazyClient),
      featureFlags: createFeatureFlagsApi(lazyClient),
      weldAgent: createWeldAgentApi(lazyClient),
      weldAgentParity: createWeldAgentParityApi(lazyClient),
      workspaceAgents: createWorkspaceAgentsApi(lazyClient),

      // WeldAgent chat + one-shot generation via the Cloudflare AI Gateway.
      ai: createAiApi(lazyClient),

      // WeldSocial — accounts, posts, campaigns, media, analytics, approvals,
      // team, settings.
      social: createSocialApi(lazyClient),

      // Account self-service (deletion) — org-less.
      account: createAccountApi(lazyClient),

      // Workspace settings — name/slug mutations + owner-only deletion.
      workspaceSettings: createWorkspaceSettingsApi(lazyClient),

      // Workspace chrome — notification bell, Cmd+K search, access requests.
      notifications: createNotificationsApi(lazyClient),
      search: createSearchApi(lazyClient),
      accessRequests: createAccessRequestsApi(lazyClient),
      // Workspace AI settings (Kubernetes editions): providers, per-feature models, keys, usage.
      aiSettings: createAiSettingsApi(lazyClient),
      // Services outside the EU (EU edition, ADR OPS-026): the workspace's opt-ins.
      outsideEuServices: createOutsideEuServicesApi(lazyClient),
      // The workspace step of connecting an AI app (Kubernetes editions on WeldID), org-less.
      mcpWorkspaceSelections: createMcpWorkspaceSelectionsApi(lazyClient),
      // WeldCRM settings (Kubernetes editions): auto-add people and companies.
      crmSettings: createCrmSettingsApi(lazyClient),
      // The WeldCRM Inbox: what happened around a customer, with a next step.
      crmSignals: createCrmSignalsApi(lazyClient),
      meetingSettings: createMeetingSettingsApi(lazyClient),
      // Reseller licensing: workspace-facing calls (managed billing, territory
      // requests, `/partner/me`). The portal itself is its own app
      // (apps/web/partner).
      partners: createPartnersApi(lazyClient),
      weldpass: createWeldPassApi(lazyClient),
      weldpassPasswords: createWeldPassPasswordsApi(lazyClient),
      weldpassDevices: createWeldPassDevicesApi(lazyClient),
      // WeldReach (reach-api) and the on-request access flow (app-api).
      bound: createBoundApi(lazyClient),
      reach: createReachApi(lazyClient),
      // WeldSheets records (sheets-api); a sheet's content goes over its room socket.
      sheets: createSheetsApi(lazyClient),
      // Rows for the live blocks in documents: a CRM list, a sheet's connected table.
      liveBlocks: createLiveBlocksApi(lazyClient),
      // WeldDocs records (docs-api); a document's content goes over its room socket.
      docs: createDocsApi(lazyClient),
      // WeldBoard records (board-api); a board's content goes over its room socket.
      boards: createBoardsApi(lazyClient),
      // WeldPhotos (rust/modules/photos); originals go up through the storage API.
      photos: createPhotosApi(lazyClient),
      // WeldVPN (rust/modules/vpn): offices, people's devices and letting one in.
      vpn: createVpnApi(lazyClient),
      // WeldSlides records (rust/modules/slides): decks, versions, publication, shows and AI; a deck's content goes over its room socket.
      presentations: createPresentationsApi(lazyClient),
      // The workspace brand kit (core-platform), used by WeldSlides first.
      brandKit: createBrandKitApi(lazyClient),
      weldsign: createWeldSignApi(lazyClient),
      // WeldPanel (panel-api): projects and their install check.
      weldpanel: createWeldPanelApi(panelClient),
      // WeldPanel analysis endpoints (explain, metric tree values), groups,
      // collaboration (definitions, annotations, comments, versions, share links)
      // and monitoring/data out (alerts, scheduled reports, exports, domains).
      weldpanelAnalysis: createWeldPanelAnalysisApi(panelClient),
      weldpanelGroups: createWeldPanelGroupsApi(panelClient),
      // WeldPanel users and groups ↔ WeldCRM people and companies (ADR PANEL-017).
      weldpanelCrmLinks: createWeldPanelCrmLinksApi(panelClient),
      weldpanelCollab: createWeldPanelCollabApi(panelClient),
      weldpanelMonitor: createWeldPanelMonitorApi(panelClient),
      // WeldMerge (merge-api): issues, pull requests, git provider connections.
      weldmerge: createWeldMergeApi(lazyClient),
      // WeldForms (forms-api): forms, folders, themes, responses, invitations, integrations.
      weldforms: createWeldFormsApi(lazyClient),
      appAccess: createAppAccessApi(lazyClient),
      // Enterprise single sign-on: domain proof, SAML connection, on/off and
      // the add-on subscription (its billing paths are forwarded to billing-worker).
      sso: createSsoApi(lazyClient),
      legalEntities: createLegalEntitiesApi(lazyClient),
      weldhr: createWeldHrApi(hrClient),
      weldhrPayroll: createWeldHrPayrollApi(hrClient),

      // WeldMeet live-session actions (host "Remove from call").
      meetingSessions: createMeetingSessionsApi(lazyClient),
      // WeldMeet recordings, transcripts and summaries (meet-api, session-scoped).
      weldmeetRecordings: createWeldmeetRecordingsApi(lazyClient),
    }),
    [lazyClient, hrClient, panelClient],
  );
}
