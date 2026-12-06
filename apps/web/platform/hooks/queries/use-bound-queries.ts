/**
 * WeldBound hooks (`/api/bound/*`, email marketing): overview, settings and
 * topics, contacts and consent, imports and suppressions, templates and the
 * renderer, campaigns (create, check, schedule, send, report), sending
 * domains, sending status and publishable keys.
 *
 * Single-record and overview hooks return the unwrapped `data`. Cursor lists
 * (`useBoundContacts`, `useBoundCampaigns`, `useBoundRecipients`) are infinite
 * queries whose pages keep the `{ data, pagination }` envelope. Every key
 * starts with `['bound']`, so the realtime sync map (`bound_*` entity events)
 * and the mutations here invalidate by prefix.
 */

import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useAppApi } from '@/lib/api/use-app-api';
import type {
  AddBoundDomainInput,
  AddBoundImportRowsInput,
  AddBoundSubscriptionInput,
  BoundAudienceCountInput,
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
} from '@weldsuite/app-api-client/schemas/bound';

const PAGE_SIZE = 50;

/** Query-key factory: `['bound', 'overview']`, `['bound', 'contacts', ...]`, … */
export const boundKeys = {
  all: ['bound'] as const,
  overview: () => [...boundKeys.all, 'overview'] as const,
  settings: () => [...boundKeys.all, 'settings'] as const,
  topics: () => [...boundKeys.all, 'topics'] as const,
  contacts: () => [...boundKeys.all, 'contacts'] as const,
  contactList: (params?: Omit<Partial<ListBoundContactsQuery>, 'cursor'>) =>
    [...boundKeys.contacts(), 'list', params ?? {}] as const,
  contact: (personId: string) => [...boundKeys.contacts(), 'detail', personId] as const,
  imports: () => [...boundKeys.all, 'imports'] as const,
  importList: () => [...boundKeys.imports(), 'list'] as const,
  import: (id: string) => [...boundKeys.imports(), 'detail', id] as const,
  suppressions: () => [...boundKeys.all, 'suppressions'] as const,
  templates: () => [...boundKeys.all, 'templates'] as const,
  templateList: (params?: Omit<Partial<ListBoundTemplatesQuery>, 'cursor'>) =>
    [...boundKeys.templates(), 'list', params ?? {}] as const,
  templateStarters: () => [...boundKeys.templates(), 'starters'] as const,
  template: (id: string) => [...boundKeys.templates(), 'detail', id] as const,
  campaigns: () => [...boundKeys.all, 'campaigns'] as const,
  campaignList: (params?: Omit<Partial<ListBoundCampaignsQuery>, 'cursor'>) =>
    [...boundKeys.campaigns(), 'list', params ?? {}] as const,
  campaign: (id: string) => [...boundKeys.campaigns(), 'detail', id] as const,
  campaignChecks: (id: string) => [...boundKeys.campaigns(), 'detail', id, 'checks'] as const,
  campaignReport: (id: string) => [...boundKeys.campaigns(), 'detail', id, 'report'] as const,
  campaignRecipients: (id: string, params?: Omit<Partial<ListBoundRecipientsQuery>, 'cursor'>) =>
    [...boundKeys.campaigns(), 'detail', id, 'recipients', params ?? {}] as const,
  audienceCount: (input: BoundAudienceCountInput) => [...boundKeys.campaigns(), 'audience-count', input] as const,
  domains: () => [...boundKeys.all, 'domains'] as const,
  sending: () => [...boundKeys.all, 'sending'] as const,
  keys: () => [...boundKeys.all, 'keys'] as const,
};

function invalidate(qc: QueryClient, ...keys: ReadonlyArray<readonly unknown[]>) {
  for (const queryKey of keys) void qc.invalidateQueries({ queryKey });
}

// ── Overview, settings, sending status ──────────────────────────────────────

export function useBoundOverview() {
  const { bound } = useAppApi();
  return useQuery({
    queryKey: boundKeys.overview(),
    queryFn: () => bound.overview(),
    select: (res) => res.data,
  });
}

export function useBoundSettings(enabled = true) {
  const { bound } = useAppApi();
  return useQuery({
    queryKey: boundKeys.settings(),
    queryFn: () => bound.getSettings(),
    select: (res) => res.data,
    enabled,
  });
}

export function useUpdateBoundSettings() {
  const { bound } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateBoundSettingsInput) => bound.updateSettings(input),
    onSuccess: () => invalidate(qc, boundKeys.settings(), boundKeys.sending(), boundKeys.campaigns()),
  });
}

export function useBoundSending(enabled = true) {
  const { bound } = useAppApi();
  return useQuery({
    queryKey: boundKeys.sending(),
    queryFn: () => bound.sending(),
    select: (res) => res.data,
    enabled,
  });
}

// ── Topics ──────────────────────────────────────────────────────────────────

export function useBoundTopics(enabled = true) {
  const { bound } = useAppApi();
  return useQuery({
    queryKey: boundKeys.topics(),
    queryFn: () => bound.listTopics(),
    select: (res) => res.data,
    enabled,
  });
}

export function useCreateBoundTopic() {
  const { bound } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateBoundTopicInput) => bound.createTopic(input),
    onSuccess: () => invalidate(qc, boundKeys.topics()),
  });
}

export function useUpdateBoundTopic() {
  const { bound } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateBoundTopicInput }) => bound.updateTopic(id, input),
    onSuccess: () => invalidate(qc, boundKeys.topics(), boundKeys.overview()),
  });
}

/** Archives the topic; the default topic answers 409. */
export function useDeleteBoundTopic() {
  const { bound } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => bound.deleteTopic(id),
    onSuccess: () => invalidate(qc, boundKeys.topics(), boundKeys.contacts(), boundKeys.overview()),
  });
}

// ── Contacts and subscriptions ──────────────────────────────────────────────

export function useBoundContacts(params: Omit<Partial<ListBoundContactsQuery>, 'cursor'> = {}) {
  const { bound } = useAppApi();
  return useInfiniteQuery({
    queryKey: boundKeys.contactList(params),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => bound.listContacts({ limit: PAGE_SIZE, ...params, cursor: pageParam }),
    getNextPageParam: (last) => (last.pagination.hasMore ? (last.pagination.cursor ?? undefined) : undefined),
  });
}

export function useBoundContact(personId: string | undefined) {
  const { bound } = useAppApi();
  return useQuery({
    queryKey: boundKeys.contact(personId ?? ''),
    queryFn: () => bound.getContact(personId as string),
    select: (res) => res.data,
    enabled: Boolean(personId),
  });
}

export function useCreateBoundContact() {
  const { bound } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateBoundContactInput) => bound.createContact(input),
    onSuccess: () => invalidate(qc, boundKeys.contacts(), boundKeys.topics(), boundKeys.overview()),
  });
}

export function useAddBoundSubscription() {
  const { bound } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ personId, input }: { personId: string; input: AddBoundSubscriptionInput }) =>
      bound.addSubscription(personId, input),
    onSuccess: () => invalidate(qc, boundKeys.contacts(), boundKeys.topics(), boundKeys.overview()),
  });
}

/** A member unsubscribes the contact from one topic. */
export function useRemoveBoundSubscription() {
  const { bound } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ personId, topicId }: { personId: string; topicId: string }) =>
      bound.removeSubscription(personId, topicId),
    onSuccess: () => invalidate(qc, boundKeys.contacts(), boundKeys.topics(), boundKeys.overview()),
  });
}

/** Deletes the contact's subscriptions, sends and events; cannot be undone. */
export function useEraseBoundContact() {
  const { bound } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (personId: string) => bound.eraseContact(personId),
    onSuccess: () =>
      invalidate(qc, boundKeys.contacts(), boundKeys.topics(), boundKeys.suppressions(), boundKeys.overview()),
  });
}

// ── Imports ─────────────────────────────────────────────────────────────────

export function useBoundImports() {
  const { bound } = useAppApi();
  return useQuery({
    queryKey: boundKeys.importList(),
    queryFn: () => bound.listImports({ limit: PAGE_SIZE }),
    select: (res) => res.data,
  });
}

export function useBoundImport(id: string | undefined) {
  const { bound } = useAppApi();
  return useQuery({
    queryKey: boundKeys.import(id ?? ''),
    queryFn: () => bound.getImport(id as string),
    select: (res) => res.data,
    enabled: Boolean(id),
  });
}

export function useCreateBoundImport() {
  const { bound } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateBoundImportInput) => bound.createImport(input),
    onSuccess: () => invalidate(qc, boundKeys.imports()),
  });
}

/** At most 1000 rows per call; the screen parses the CSV and sends it in chunks. */
export function useAddBoundImportRows() {
  const { bound } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: AddBoundImportRowsInput }) => bound.addImportRows(id, input),
    onSuccess: (_res, { id }) => invalidate(qc, boundKeys.import(id)),
  });
}

export function useCompleteBoundImport() {
  const { bound } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => bound.completeImport(id),
    onSuccess: () => invalidate(qc, boundKeys.imports(), boundKeys.contacts(), boundKeys.topics(), boundKeys.overview()),
  });
}

// ── Suppressions ────────────────────────────────────────────────────────────

export function useBoundSuppressions() {
  const { bound } = useAppApi();
  return useQuery({
    queryKey: boundKeys.suppressions(),
    queryFn: () => bound.listSuppressions({ limit: 200 }),
    select: (res) => res.data,
  });
}

export function useCreateBoundSuppression() {
  const { bound } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateBoundSuppressionInput) => bound.createSuppression(input),
    onSuccess: () => invalidate(qc, boundKeys.suppressions()),
  });
}

export function useDeleteBoundSuppression() {
  const { bound } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => bound.deleteSuppression(id),
    onSuccess: () => invalidate(qc, boundKeys.suppressions()),
  });
}

// ── Templates, render, assets ───────────────────────────────────────────────

export function useBoundTemplates(params: Omit<Partial<ListBoundTemplatesQuery>, 'cursor'> = {}) {
  const { bound } = useAppApi();
  return useQuery({
    queryKey: boundKeys.templateList(params),
    queryFn: () => bound.listTemplates({ limit: 100, ...params }),
    select: (res) => res.data,
  });
}

/** The starters shipped with the app: they never change while the app runs. */
export function useBoundStarterTemplates() {
  const { bound } = useAppApi();
  return useQuery({
    queryKey: boundKeys.templateStarters(),
    queryFn: () => bound.listStarterTemplates(),
    select: (res) => res.data,
    staleTime: Infinity,
  });
}

export function useBoundTemplate(id: string | undefined) {
  const { bound } = useAppApi();
  return useQuery({
    queryKey: boundKeys.template(id ?? ''),
    queryFn: () => bound.getTemplate(id as string),
    select: (res) => res.data,
    enabled: Boolean(id),
  });
}

export function useCreateBoundTemplate() {
  const { bound } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateBoundTemplateInput) => bound.createTemplate(input),
    onSuccess: () => invalidate(qc, boundKeys.templates()),
  });
}

export function useUpdateBoundTemplate() {
  const { bound } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateBoundTemplateInput }) => bound.updateTemplate(id, input),
    onSuccess: (res, { id }) => {
      qc.setQueryData(boundKeys.template(id), res);
      invalidate(qc, boundKeys.templates());
    },
  });
}

export function useDeleteBoundTemplate() {
  const { bound } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => bound.deleteTemplate(id),
    onSuccess: () => invalidate(qc, boundKeys.templates()),
  });
}

/** Preview of a document: `mutateAsync({ document, subject?, preheader?, personId? })` → `{ data: { html, text, warnings } }`. */
export function useRenderBoundDocument() {
  const { bound } = useAppApi();
  return useMutation({
    mutationFn: (input: RenderBoundDocumentInput) => bound.render(input),
  });
}

/** Image up to 5 MB → `{ data: { id, url } }`. */
export function useUploadBoundAsset() {
  const { bound } = useAppApi();
  return useMutation({
    mutationFn: (file: File) => bound.uploadAsset(file),
  });
}

// ── Campaigns ───────────────────────────────────────────────────────────────

export function useBoundCampaigns(params: Omit<Partial<ListBoundCampaignsQuery>, 'cursor'> = {}) {
  const { bound } = useAppApi();
  return useInfiniteQuery({
    queryKey: boundKeys.campaignList(params),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => bound.listCampaigns({ limit: PAGE_SIZE, ...params, cursor: pageParam }),
    getNextPageParam: (last) => (last.pagination.hasMore ? (last.pagination.cursor ?? undefined) : undefined),
  });
}

export function useBoundCampaign(id: string | undefined) {
  const { bound } = useAppApi();
  return useQuery({
    queryKey: boundKeys.campaign(id ?? ''),
    queryFn: () => bound.getCampaign(id as string),
    select: (res) => res.data,
    enabled: Boolean(id),
  });
}

export function useCreateBoundCampaign() {
  const { bound } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateBoundCampaignInput) => bound.createCampaign(input),
    onSuccess: () => invalidate(qc, boundKeys.campaigns(), boundKeys.overview()),
  });
}

/** Only in `draft` or `paused` (paused: subject and content stay fixed). */
export function useUpdateBoundCampaign() {
  const { bound } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateBoundCampaignInput }) => bound.updateCampaign(id, input),
    onSuccess: (res, { id }) => {
      qc.setQueryData(boundKeys.campaign(id), res);
      invalidate(qc, boundKeys.campaigns(), boundKeys.overview());
    },
  });
}

/** 409 while the campaign is `sending` or `paused`. */
export function useDeleteBoundCampaign() {
  const { bound } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => bound.deleteCampaign(id),
    onSuccess: () => invalidate(qc, boundKeys.campaigns(), boundKeys.overview()),
  });
}

export function useDuplicateBoundCampaign() {
  const { bound } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => bound.duplicateCampaign(id),
    onSuccess: () => invalidate(qc, boundKeys.campaigns(), boundKeys.overview()),
  });
}

/** How many people a topic and lists would reach; a read, so it is a query. */
export function useBoundAudienceCount(input: BoundAudienceCountInput | null) {
  const { bound } = useAppApi();
  return useQuery({
    queryKey: boundKeys.audienceCount(input ?? { topicId: '', listIds: [], excludeListIds: [] }),
    queryFn: () => bound.audienceCount(input as BoundAudienceCountInput),
    select: (res) => res.data,
    enabled: Boolean(input?.topicId),
  });
}

/** The pre-send checklist (`ok`, `checks[]` keyed `topic`, `audience`, `domain`, …). */
export function useBoundCampaignChecks(id: string | undefined, enabled = true) {
  const { bound } = useAppApi();
  return useQuery({
    queryKey: boundKeys.campaignChecks(id ?? ''),
    queryFn: () => bound.campaignChecks(id as string),
    select: (res) => res.data,
    enabled: Boolean(id) && enabled,
    staleTime: 0,
  });
}

/** Up to 5 workspace members; not counted. */
export function useSendBoundTest() {
  const { bound } = useAppApi();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: SendBoundTestInput }) => bound.sendTest(id, input),
  });
}

const invalidateAfterTransition = (qc: QueryClient) =>
  invalidate(qc, boundKeys.campaigns(), boundKeys.overview(), boundKeys.sending());

/** 422 `CHECKS_FAILED` with the failing checks in `details` when a check fails. `scheduledAt` null or absent sends now. */
export function useScheduleBoundCampaign() {
  const { bound } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input?: ScheduleBoundCampaignInput }) => bound.scheduleCampaign(id, input),
    onSuccess: () => invalidateAfterTransition(qc),
  });
}

/** Pass the campaign id: `mutate(id)`. */
export function useUnscheduleBoundCampaign() {
  const { bound } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => bound.unscheduleCampaign(id),
    onSuccess: () => invalidateAfterTransition(qc),
  });
}

export function usePauseBoundCampaign() {
  const { bound } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => bound.pauseCampaign(id),
    onSuccess: () => invalidateAfterTransition(qc),
  });
}

export function useResumeBoundCampaign() {
  const { bound } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => bound.resumeCampaign(id),
    onSuccess: () => invalidateAfterTransition(qc),
  });
}

export function useCancelBoundCampaign() {
  const { bound } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => bound.cancelCampaign(id),
    onSuccess: () => invalidateAfterTransition(qc),
  });
}

/** Pass `refetchMs` (e.g. 15_000) while the campaign is `sending`; the realtime events cover the rest. */
export function useBoundCampaignReport(id: string | undefined, refetchMs?: number | false) {
  const { bound } = useAppApi();
  return useQuery({
    queryKey: boundKeys.campaignReport(id ?? ''),
    queryFn: () => bound.campaignReport(id as string),
    select: (res) => res.data,
    enabled: Boolean(id),
    refetchInterval: refetchMs || false,
  });
}

export function useBoundRecipients(id: string | undefined, params: Omit<Partial<ListBoundRecipientsQuery>, 'cursor'> = {}) {
  const { bound } = useAppApi();
  return useInfiniteQuery({
    queryKey: boundKeys.campaignRecipients(id ?? '', params),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => bound.listRecipients(id as string, { limit: PAGE_SIZE, ...params, cursor: pageParam }),
    getNextPageParam: (last) => (last.pagination.hasMore ? (last.pagination.cursor ?? undefined) : undefined),
    enabled: Boolean(id),
  });
}

// ── Sending domains ─────────────────────────────────────────────────────────

export function useBoundDomains(enabled = true) {
  const { bound } = useAppApi();
  return useQuery({
    queryKey: boundKeys.domains(),
    queryFn: () => bound.listDomains(),
    select: (res) => res.data,
    enabled,
  });
}

const invalidateAfterDomain = (qc: QueryClient) => invalidate(qc, boundKeys.domains(), boundKeys.sending());

export function useAddBoundDomain() {
  const { bound } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: AddBoundDomainInput) => bound.addDomain(input),
    onSuccess: () => invalidateAfterDomain(qc),
  });
}

export function useVerifyBoundDomain() {
  const { bound } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => bound.verifyDomain(id),
    onSuccess: () => invalidateAfterDomain(qc),
  });
}

/** Registers the domain with the MTA for the marketing pool. */
export function useEnableBoundDomain() {
  const { bound } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => bound.enableDomain(id),
    onSuccess: () => invalidateAfterDomain(qc),
  });
}

// ── Publishable keys ────────────────────────────────────────────────────────

export function useBoundKeys(enabled = true) {
  const { bound } = useAppApi();
  return useQuery({
    queryKey: boundKeys.keys(),
    queryFn: () => bound.listKeys(),
    select: (res) => res.data,
    enabled,
  });
}

export function useCreateBoundKey() {
  const { bound } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateBoundPublishableKeyInput) => bound.createKey(input),
    onSuccess: () => invalidate(qc, boundKeys.keys()),
  });
}

export function useDeleteBoundKey() {
  const { bound } = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => bound.deleteKey(id),
    onSuccess: () => invalidate(qc, boundKeys.keys()),
  });
}
