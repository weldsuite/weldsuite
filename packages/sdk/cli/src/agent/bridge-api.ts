/** Calls to `/v1/agent-bridge`, WeldSuite's side of a connected agent. */

import { apiRequest, type CliConfig } from '../api.js';
import { ApiError } from '../errors.js';
import type { Job } from './prompt.js';

/** The server answers a waiting call within 25 seconds. */
const WAITING_CALL_MS = 60_000;
const CALL_MS = 30_000;

export interface ConnectedAgent {
  id: string;
  name: string;
  status: string;
}

export interface Inbox {
  runs: Job[];
  /** Runs to stop. */
  stop: string[];
  paused: boolean;
}

export type Outcome = 'done' | 'failed' | 'stopped';

export interface Approval {
  id: string;
  status: 'pending' | 'approved' | 'rejected';
  reason?: string | null;
}

/** Who is calling: the agent, and the one bridge that holds it. */
export interface Holder {
  agentId: string;
  bridgeId: string;
}

export function connect(
  config: CliConfig,
  body: { bridgeId: string; computer: string; name?: string },
): Promise<{ agent: ConnectedAgent; created: boolean }> {
  return apiRequest(config, 'POST', '/v1/agent-bridge/connect', { body, timeoutMs: CALL_MS });
}

export function readInbox(
  config: CliConfig,
  body: Holder & { computer: string; active: string[]; capacity: number },
  signal?: AbortSignal,
): Promise<Inbox> {
  return apiRequest(config, 'POST', '/v1/agent-bridge/inbox', { body, timeoutMs: WAITING_CALL_MS, signal });
}

export function finish(
  config: CliConfig,
  runId: string,
  body: Holder & { outcome: Outcome; text?: string; turns?: number },
): Promise<void> {
  return apiRequest(config, 'POST', `/v1/agent-bridge/runs/${encodeURIComponent(runId)}/finish`, {
    body,
    timeoutMs: CALL_MS,
  });
}

export function askApproval(
  config: CliConfig,
  runId: string,
  body: Holder & { toolName: string; label: string; detail: string },
): Promise<Approval> {
  return apiRequest(config, 'POST', `/v1/agent-bridge/runs/${encodeURIComponent(runId)}/approvals`, {
    body,
    timeoutMs: CALL_MS,
  });
}

export function readApproval(config: CliConfig, id: string): Promise<Approval> {
  return apiRequest(config, 'GET', `/v1/agent-bridge/approvals/${encodeURIComponent(id)}`, {
    timeoutMs: WAITING_CALL_MS,
  });
}

export function disconnect(config: CliConfig, body: Holder): Promise<void> {
  return apiRequest(config, 'POST', '/v1/agent-bridge/disconnect', { body, timeoutMs: 5000 });
}

/** Whether trying again can help: no answer, a busy server, a rate limit. */
export function isTemporary(cause: unknown): boolean {
  if (!(cause instanceof ApiError)) return true;
  return cause.status >= 500 || cause.status === 429 || cause.status === 408;
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const done = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
}

/**
 * What is left of a second since `since`. The server holds a waiting call
 * open; should something in between answer at once, this keeps the next one
 * from following on its heels.
 */
export function spacing(since: number): number {
  return Math.max(0, 1000 - (Date.now() - since));
}

/** 1, 2, 4 … at most 30 seconds. */
export function backoff(attempt: number): number {
  return Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5));
}
