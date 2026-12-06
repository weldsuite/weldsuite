/**
 * WeldMerge security scanning hooks: the overview, findings, scans,
 * dependencies, the workspace policy and a pull request's security report.
 *
 * Every key sits under `['weldmerge']`, the root the realtime sync map
 * invalidates for the `merge_scan`, `merge_finding` and
 * `merge_security_settings` entity events (lib/realtime/sync-map.ts).
 *
 * The routes answer 404 while the `weldmerge-security` flag is off, so every
 * query takes an `enabled` switch the screens fill from `useFeatureFlag`.
 */

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAppApi } from '@/lib/api/use-app-api';
import type {
  BulkMergeFindingsInput,
  CreateMergeFindingIssueInput,
  CreateMergeFindingIssuesInput,
  ExplainMergeFindingInput,
  ListMergeDependenciesQuery,
  ListMergeFindingsQuery,
  ListMergeScansQuery,
  MergeSbomFormat,
  UpdateMergeFindingInput,
  UpdateMergeSecuritySettingsInput,
} from '@weldsuite/app-api-client/schemas/weldmerge-security';

// The roots of the keys this file invalidates in other hooks: literals, not an import, so a test that
// mocks `use-weldmerge-queries` can still load the screens that use these hooks.
const MERGE_ROOT = ['weldmerge'] as const;
const MERGE_ISSUES = [...MERGE_ROOT, 'issues'] as const;
const MERGE_REPOSITORIES = [...MERGE_ROOT, 'repositories'] as const;

export const mergeSecurityKeys = {
  all: [...MERGE_ROOT, 'security'] as const,
  overview: (repositoryId?: string) => [...mergeSecurityKeys.all, 'overview', repositoryId ?? 'all'] as const,
  findings: () => [...mergeSecurityKeys.all, 'findings'] as const,
  findingList: (params: ListMergeFindingsQuery) => [...mergeSecurityKeys.findings(), 'list', params] as const,
  finding: (id: string) => [...mergeSecurityKeys.findings(), 'detail', id] as const,
  scans: () => [...mergeSecurityKeys.all, 'scans'] as const,
  scanList: (params: ListMergeScansQuery) => [...mergeSecurityKeys.scans(), 'list', params] as const,
  dependencies: (repositoryId: string, params: ListMergeDependenciesQuery) =>
    [...mergeSecurityKeys.all, 'dependencies', repositoryId, params] as const,
  settings: () => [...mergeSecurityKeys.all, 'settings'] as const,
  pullRequest: (pullRequestId: string) => [...mergeSecurityKeys.all, 'pull-request', pullRequestId] as const,
};

/** A queued or running scan changes while you look at it: poll lightly until it ends. */
const SCAN_POLL_MS = 5000;

export function useMergeSecurityOverview(repositoryId: string | undefined, enabled = true) {
  const { weldmerge } = useAppApi();
  return useQuery({
    queryKey: mergeSecurityKeys.overview(repositoryId),
    queryFn: () => weldmerge.security.overview({ repositoryId }),
    select: (res) => res.data,
    enabled,
  });
}

export function useMergeFindings(params: ListMergeFindingsQuery, enabled = true) {
  const { weldmerge } = useAppApi();
  return useInfiniteQuery({
    queryKey: mergeSecurityKeys.findingList(params),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => weldmerge.security.findings.list({ ...params, cursor: pageParam }),
    getNextPageParam: (last) => (last.pagination.hasMore ? (last.pagination.cursor ?? undefined) : undefined),
    select: (data) => ({
      findings: data.pages.flatMap((page) => page.data),
      totalCount: data.pages[0]?.pagination.totalCount ?? 0,
    }),
    enabled,
  });
}

export function useMergeFinding(id: string, enabled = true) {
  const { weldmerge } = useAppApi();
  return useQuery({
    queryKey: mergeSecurityKeys.finding(id),
    queryFn: () => weldmerge.security.findings.get(id),
    select: (res) => res.data,
    enabled: enabled && id !== '',
  });
}

export function useMergeScans(params: ListMergeScansQuery, enabled = true) {
  const { weldmerge } = useAppApi();
  return useQuery({
    queryKey: mergeSecurityKeys.scanList(params),
    queryFn: () => weldmerge.security.scans.list(params),
    select: (res) => res.data,
    enabled,
  });
}

export function useMergeDependencies(repositoryId: string, params: ListMergeDependenciesQuery, enabled = true) {
  const { weldmerge } = useAppApi();
  return useInfiniteQuery({
    queryKey: mergeSecurityKeys.dependencies(repositoryId, params),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => weldmerge.repositories.dependencies(repositoryId, { ...params, cursor: pageParam }),
    getNextPageParam: (last) => (last.pagination.hasMore ? (last.pagination.cursor ?? undefined) : undefined),
    select: (data) => ({
      dependencies: data.pages.flatMap((page) => page.data),
      totalCount: data.pages[0]?.pagination.totalCount ?? 0,
    }),
    enabled: enabled && repositoryId !== '',
  });
}

export function useMergeSecuritySettings(enabled = true) {
  const { weldmerge } = useAppApi();
  return useQuery({
    queryKey: mergeSecurityKeys.settings(),
    queryFn: () => weldmerge.security.settings.get(),
    select: (res) => res.data,
    enabled,
  });
}

/** The latest scan of a pull request, its conclusion and what it introduced. */
export function useMergePullRequestSecurity(pullRequestId: string, enabled = true) {
  const { weldmerge } = useAppApi();
  return useQuery({
    queryKey: mergeSecurityKeys.pullRequest(pullRequestId),
    queryFn: () => weldmerge.security.pullRequest(pullRequestId),
    select: (res) => res.data,
    enabled: enabled && pullRequestId !== '',
    refetchInterval: (query) => {
      const status = query.state.data?.data.scan?.status;
      return status === 'queued' || status === 'running' ? SCAN_POLL_MS : false;
    },
  });
}

// ---------------------------------------------------------------------------
// Mutations
// ---------------------------------------------------------------------------

function useInvalidateSecurity() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: mergeSecurityKeys.all });
  };
}

export function useUpdateMergeFinding() {
  const { weldmerge } = useAppApi();
  const invalidate = useInvalidateSecurity();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateMergeFindingInput }) =>
      weldmerge.security.findings.update(id, input).then((res) => res.data),
    onSuccess: invalidate,
  });
}

export function useBulkMergeFindings() {
  const { weldmerge } = useAppApi();
  const invalidate = useInvalidateSecurity();
  return useMutation({
    mutationFn: (input: BulkMergeFindingsInput) => weldmerge.security.findings.bulk(input).then((res) => res.data),
    onSuccess: invalidate,
  });
}

export function useCreateMergeFindingIssue() {
  const { weldmerge } = useAppApi();
  const queryClient = useQueryClient();
  const invalidate = useInvalidateSecurity();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input?: CreateMergeFindingIssueInput }) =>
      weldmerge.security.findings.createIssue(id, input).then((res) => res.data),
    onSuccess: () => {
      invalidate();
      // The new issue shows up in the issue lists.
      void queryClient.invalidateQueries({ queryKey: MERGE_ISSUES });
    },
  });
}

export function useCreateMergeFindingIssues() {
  const { weldmerge } = useAppApi();
  const queryClient = useQueryClient();
  const invalidate = useInvalidateSecurity();
  return useMutation({
    mutationFn: (input: CreateMergeFindingIssuesInput) =>
      weldmerge.security.findings.createIssues(input).then((res) => res.data),
    onSuccess: () => {
      invalidate();
      void queryClient.invalidateQueries({ queryKey: MERGE_ISSUES });
    },
  });
}

/** AI explanation or fix. A mutation, not a query: every answer is charged in credits. */
export function useExplainMergeFinding() {
  const { weldmerge } = useAppApi();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: ExplainMergeFindingInput }) =>
      weldmerge.security.findings.explain(id, input).then((res) => res.data),
  });
}

export function useUpdateMergeSecuritySettings() {
  const { weldmerge } = useAppApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateMergeSecuritySettingsInput) =>
      weldmerge.security.settings.update(input).then((res) => res.data),
    onSuccess: (settings) => {
      queryClient.setQueryData(mergeSecurityKeys.settings(), { data: settings });
      void queryClient.invalidateQueries({ queryKey: mergeSecurityKeys.all });
    },
  });
}

/** *Scan now*. The caller reads `error.code` (`SCAN_RATE_LIMITED`, `SCANNING_OFF`, …). */
export function useStartMergeScan() {
  const { weldmerge } = useAppApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (repositoryId: string) => weldmerge.repositories.startScan(repositoryId).then((res) => res.data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: MERGE_REPOSITORIES });
      void queryClient.invalidateQueries({ queryKey: mergeSecurityKeys.all });
    },
  });
}

/** Turns security scanning on or off for a repository. */
export function useToggleMergeSecurityScan() {
  const { weldmerge } = useAppApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, securityScan }: { id: string; securityScan: boolean }) =>
      weldmerge.repositories.update(id, { securityScan }).then((res) => res.data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: MERGE_REPOSITORIES });
      void queryClient.invalidateQueries({ queryKey: mergeSecurityKeys.all });
    },
  });
}

// ---------------------------------------------------------------------------
// Downloads
// ---------------------------------------------------------------------------

function fileNameFromResponse(response: Response, fallback: string): string {
  const header = response.headers.get('content-disposition');
  const match = header ? /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(header) : null;
  if (!match?.[1]) return fallback;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.rel = 'noopener noreferrer';
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  // Some browsers cancel the download when the URL is revoked in the same tick.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export type MergeSecurityExport = { kind: 'sbom'; format: MergeSbomFormat } | { kind: 'vex' };

/** Downloads a repository's SBOM (CycloneDX or SPDX) or its VEX document. */
export function useExportMergeSecurity() {
  const { weldmerge } = useAppApi();
  return useMutation<void, Error, { repositoryId: string; repositoryName: string; export: MergeSecurityExport }>({
    mutationFn: async ({ repositoryId, repositoryName, export: what }) => {
      const base = repositoryName.replace(/[^A-Za-z0-9._-]+/g, '-');
      if (what.kind === 'vex') {
        const response = await weldmerge.repositories.vex(repositoryId);
        saveBlob(await response.blob(), fileNameFromResponse(response, `${base}-vex.cdx.json`));
        return;
      }
      const response = await weldmerge.repositories.sbom(repositoryId, what.format);
      const fallback = what.format === 'spdx' ? `${base}-sbom.spdx.json` : `${base}-sbom.cdx.json`;
      saveBlob(await response.blob(), fileNameFromResponse(response, fallback));
    },
  });
}
