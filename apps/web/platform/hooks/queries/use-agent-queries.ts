/**
 * Workspace AI agents — TanStack Query hooks.
 */

import { useCallback } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAtomValue, useSetAtom } from 'jotai';
import { useAppApi } from '@/lib/api/use-app-api';
import { useIdleAwareRefetchInterval } from '@/hooks/use-user-idle';
import { refreshAfterDelete } from '@/lib/refresh-after-delete';
import { runsPollInterval, runsWatchAtom } from './agent-runs-watch';
import type {
  CreateWorkspaceAgentInput,
  UpdateWorkspaceAgentInput,
  UpdateWorkspaceAgentAccessInput,
  UpdateWorkspaceAgentSubagentsInput,
  WorkspaceAgent,
  WorkspaceAgentDetail,
  WorkspaceAgentRun,
} from '@weldsuite/app-api-client/schemas/workspace-agents';

const AGENT_ROOT = ['workspace-agents'] as const;

export const agentKeys = {
  all: AGENT_ROOT,
  list: (filters?: { status?: string }) => [...AGENT_ROOT, 'list', filters] as const,
  detail: (id: string) => [...AGENT_ROOT, 'detail', id] as const,
  connection: (id: string) => [...AGENT_ROOT, 'connection', id] as const,
  runs: (agentId: string) => [...AGENT_ROOT, 'runs', agentId] as const,
  tools: [...AGENT_ROOT, 'tools'] as const,
  grantable: [...AGENT_ROOT, 'grantable'] as const,
};

/** @deprecated Use WorkspaceAgent — kept for sidebar consumers. */
export type Agent = WorkspaceAgent;

export type AgentRun = WorkspaceAgentRun;

export interface AgentWithRuns extends WorkspaceAgentDetail {
  recentRuns: AgentRun[];
}

export function useAgents(filters?: { status?: string }, enabled = true) {
  const api = useAppApi();
  return useQuery({
    queryKey: agentKeys.list(filters),
    queryFn: async (): Promise<WorkspaceAgent[]> => {
      const res = await api.workspaceAgents.list(filters?.status);
      return res.data ?? [];
    },
    enabled,
  });
}

export function useAgent(id: string) {
  const api = useAppApi();
  return useQuery({
    queryKey: agentKeys.detail(id),
    queryFn: async (): Promise<AgentWithRuns | undefined> => {
      // Runs are secondary: a failing runs call must not hide the agent itself.
      const [detail, runs] = await Promise.all([
        api.workspaceAgents.get(id),
        api.workspaceAgents.listRuns(id, 20).catch(() => ({ data: [] as AgentRun[] })),
      ]);
      if (!detail.data) return undefined;
      return {
        ...detail.data,
        recentRuns: runs.data ?? [],
      };
    },
    enabled: !!id,
  });
}

/** How often an open page checks whether a connected agent's computer is there. */
const CONNECTION_POLL_MS = 15_000;

/** Whether a connected agent's computer is there, kept fresh while its page is open. */
export function useAgentConnection(id: string) {
  const api = useAppApi();
  const queryKey = agentKeys.connection(id);
  const refetchInterval = useIdleAwareRefetchInterval(queryKey, CONNECTION_POLL_MS);
  return useQuery({
    queryKey,
    queryFn: async () => (await api.workspaceAgents.get(id)).data?.connection ?? null,
    refetchInterval,
  });
}

/**
 * The agent's latest runs. While one is queued or running, or one the user
 * just started has not shown up yet (see {@link useWatchAgentRuns}), the list
 * re-reads itself every few seconds.
 */
export function useAgentRuns(agentId: string) {
  const api = useAppApi();
  const watch = useAtomValue(runsWatchAtom)[agentId];
  return useQuery({
    queryKey: agentKeys.runs(agentId),
    queryFn: async () => {
      const res = await api.workspaceAgents.listRuns(agentId, 30);
      const runs = res.data ?? [];
      return { runs, total: runs.length };
    },
    enabled: !!agentId,
    refetchInterval: (query) => runsPollInterval(query.state.data?.runs ?? [], watch),
  });
}

/** Call right after starting a run: the run list then follows it until it has finished. */
export function useWatchAgentRuns() {
  const qc = useQueryClient();
  const setWatch = useSetAtom(runsWatchAtom);
  return useCallback(
    (agentId: string) => {
      const cached = qc.getQueryData<{ runs: AgentRun[] }>(agentKeys.runs(agentId));
      setWatch((prev) => ({
        ...prev,
        [agentId]: { since: Date.now(), knownRunIds: cached ? cached.runs.map((run) => run.id) : null },
      }));
    },
    [qc, setWatch],
  );
}

export function useAgentTools() {
  const api = useAppApi();
  return useQuery({
    queryKey: agentKeys.tools,
    queryFn: async () => {
      const res = await api.workspaceAgents.listTools();
      return res.data ?? [];
    },
  });
}

export function useGrantablePermissions() {
  const api = useAppApi();
  return useQuery({
    queryKey: agentKeys.grantable,
    queryFn: async () => {
      const res = await api.workspaceAgents.listGrantablePermissions();
      return res.data ?? [];
    },
  });
}

export function useCreateAgent() {
  const api = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateWorkspaceAgentInput) => api.workspaceAgents.create(data),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: agentKeys.all });
    },
  });
}

export function useUpdateAgent(id: string) {
  const api = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: UpdateWorkspaceAgentInput) => api.workspaceAgents.update(id, data),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: agentKeys.all });
    },
  });
}

/** Owner, visibility and members (the agent's owner or a manager). */
export function useUpdateAgentAccess(id: string) {
  const api = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: UpdateWorkspaceAgentAccessInput) => api.workspaceAgents.updateAccess(id, data),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: agentKeys.all });
    },
  });
}

/** The agents this agent may hand work to. */
export function useUpdateAgentSubagents(id: string) {
  const api = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: UpdateWorkspaceAgentSubagentsInput) => api.workspaceAgents.updateSubagents(id, data),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: agentKeys.all });
    },
  });
}

/**
 * The current user's one continuous chat with the agent (created on first
 * use, so the POST is safe to repeat).
 */
export function useAgentMainChat(agentId: string) {
  const api = useAppApi();
  return useQuery({
    queryKey: [...agentKeys.detail(agentId), 'main-chat'] as const,
    queryFn: async () => {
      const res = await api.workspaceAgents.mainChat(agentId);
      return res.data;
    },
    enabled: !!agentId,
    staleTime: Infinity,
    retry: false,
  });
}

export function useActivateAgent() {
  const api = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.workspaceAgents.activate(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: agentKeys.all });
    },
  });
}

export function usePauseAgent() {
  const api = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.workspaceAgents.pause(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: agentKeys.all });
    },
  });
}

export function useDeleteAgent() {
  const api = useAppApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.workspaceAgents.delete(id),
    onSuccess: (_data, id) => {
      refreshAfterDelete(qc, id, [agentKeys.all]);
    },
  });
}

export function useRunAgent() {
  const api = useAppApi();
  const qc = useQueryClient();
  const watchRuns = useWatchAgentRuns();
  return useMutation({
    mutationFn: ({ id, message }: { id: string; message?: string }) =>
      api.workspaceAgents.run(id, { message }),
    // The run is on the list while it works, not only once the call returns.
    onMutate: (vars) => watchRuns(vars.id),
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: agentKeys.runs(vars.id) });
      void qc.invalidateQueries({ queryKey: agentKeys.detail(vars.id) });
    },
  });
}
