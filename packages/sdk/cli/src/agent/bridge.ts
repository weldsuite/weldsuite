/**
 * The loop of `weld agent connect`: wait for messages, give each to its
 * chat's Claude Code session, hand the reply back. It only ever calls out, so
 * the computer needs no open port.
 */

import { ApiError, CliError } from '../errors.js';
import { backoff, isTemporary, sleep, spacing, type Inbox, type Outcome } from './bridge-api.js';
import type { TurnResult } from './claude.js';
import type { Job } from './prompt.js';

export interface BridgeApi {
  inbox(active: string[], capacity: number, signal: AbortSignal): Promise<Inbox>;
  finish(runId: string, outcome: Outcome, text?: string, turns?: number): Promise<void>;
}

export interface BridgeLog {
  info(message: string): void;
  warn(message: string): void;
}

export interface BridgeOptions {
  api: BridgeApi;
  work(job: Job, signal: AbortSignal): Promise<TurnResult>;
  /** Chats worked on at the same time. */
  parallel: number;
  log: BridgeLog;
  wait?(ms: number, signal?: AbortSignal): Promise<void>;
}

/** What ends the bridge, in words that say what to do. */
export function fatal(cause: unknown): CliError | null {
  if (!(cause instanceof ApiError) || isTemporary(cause)) return null;
  if (cause.code === 'BRIDGE_REPLACED') {
    return new CliError('This agent was connected from somewhere else, so this connection ended.');
  }
  if (cause.status === 404) {
    return new CliError('The agent was deleted, or is not yours any more. Run weld agent connect to start again.');
  }
  return cause;
}

const FINISH_ATTEMPTS = 8;

/** Runs until `signal` is aborted; throws when it can't go on. */
export async function runBridge(options: BridgeOptions, signal: AbortSignal): Promise<void> {
  const { api, log, parallel } = options;
  const wait = options.wait ?? sleep;
  const active = new Map<string, { stop: AbortController; done: Promise<void> }>();

  const handIn = async (job: Job, result: TurnResult, stopped: boolean): Promise<void> => {
    let outcome: Outcome = result.ok ? 'done' : 'failed';
    if (stopped) outcome = 'stopped';
    for (let attempt = 0; attempt < FINISH_ATTEMPTS; attempt += 1) {
      try {
        await api.finish(job.id, outcome, stopped ? undefined : result.text, result.turns);
        return;
      } catch (cause) {
        // 409: it ended on the other side already (stopped, or replaced).
        if (cause instanceof ApiError && cause.status === 409) return;
        if (!isTemporary(cause)) {
          log.warn(`Could not post the reply: ${(cause as Error).message}`);
          return;
        }
        await wait(backoff(attempt));
      }
    }
    log.warn('Could not post the reply: WeldSuite did not answer.');
  };

  const start = (job: Job): void => {
    if (active.has(job.id)) return;
    const stop = new AbortController();
    const done = (async () => {
      log.info(`Working on: ${job.text.replace(/\s+/g, ' ').trim().slice(0, 80) || '(a mention)'}`);
      let result: TurnResult;
      try {
        result = await options.work(job, stop.signal);
      } catch (cause) {
        const text = cause instanceof Error ? cause.message : String(cause);
        result = { ok: false, text, sessionGone: false };
      }
      const stopped = stop.signal.aborted;
      // Disconnecting: the server tells the chat that this was interrupted.
      if (stopped && signal.aborted) return;
      await handIn(job, result, stopped);
      if (stopped) log.info('Stopped.');
      else if (result.ok) log.info('Replied in the chat.');
      else log.warn(`Failed: ${result.text}`);
    })().finally(() => active.delete(job.id));
    active.set(job.id, { stop, done });
  };

  let failures = 0;
  try {
    while (!signal.aborted) {
      let inbox: Inbox;
      const asked = Date.now();
      try {
        inbox = await api.inbox([...active.keys()], Math.max(0, parallel - active.size), signal);
      } catch (cause) {
        if (signal.aborted) break;
        const end = fatal(cause);
        if (end) throw end;
        if (failures === 0) log.warn('Lost the connection to WeldSuite. Trying again…');
        await wait(backoff(failures), signal);
        failures += 1;
        continue;
      }
      if (failures > 0) log.info('Connected again.');
      failures = 0;
      for (const id of inbox.stop) active.get(id)?.stop.abort();
      for (const job of inbox.runs) start(job);
      // Also after a stop: a session takes a moment to end.
      if (inbox.runs.length === 0) await wait(spacing(asked), signal);
    }
  } finally {
    for (const run of active.values()) run.stop.abort();
    const enough = new AbortController();
    await Promise.race([
      Promise.allSettled([...active.values()].map((run) => run.done)),
      wait(8000, enough.signal),
    ]);
    enough.abort();
  }
}
