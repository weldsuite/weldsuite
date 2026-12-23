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

type Wait = NonNullable<BridgeOptions['wait']>;
/** The jobs being worked on, by their id. */
type Active = Map<string, { stop: AbortController; done: Promise<void> }>;

/** Posts what a session answered, trying again while WeldSuite can't be reached. */
async function handIn(
  { api, log }: BridgeOptions,
  wait: Wait,
  job: Job,
  result: TurnResult,
  stopped: boolean,
): Promise<void> {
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
}

/** Has a session do one job, and posts what came of it. */
async function workOn(
  options: BridgeOptions,
  wait: Wait,
  job: Job,
  stop: AbortSignal,
  disconnect: AbortSignal,
): Promise<void> {
  const { log } = options;
  log.info(`Working on: ${job.text.replace(/\s+/g, ' ').trim().slice(0, 80) || '(a mention)'}`);
  let result: TurnResult;
  try {
    result = await options.work(job, stop);
  } catch (cause) {
    const text = cause instanceof Error ? cause.message : String(cause);
    result = { ok: false, text, sessionGone: false };
  }
  const stopped = stop.aborted;
  // Disconnecting: the server tells the chat that this was interrupted.
  if (stopped && disconnect.aborted) return;
  await handIn(options, wait, job, result, stopped);
  if (stopped) log.info('Stopped.');
  else if (result.ok) log.info('Replied in the chat.');
  else log.warn(`Failed: ${result.text}`);
}

/** What WeldSuite has for us, however long it can't be reached; `null` when we disconnect. */
async function nextInbox(
  { api, log, parallel }: BridgeOptions,
  wait: Wait,
  active: Active,
  signal: AbortSignal,
): Promise<Inbox | null> {
  let failures = 0;
  while (!signal.aborted) {
    try {
      // Asked anew each time: a job may have ended while there was no connection.
      const inbox = await api.inbox([...active.keys()], Math.max(0, parallel - active.size), signal);
      if (failures > 0) log.info('Connected again.');
      return inbox;
    } catch (cause) {
      if (signal.aborted) break;
      const end = fatal(cause);
      if (end) throw end;
      if (failures === 0) log.warn('Lost the connection to WeldSuite. Trying again…');
      await wait(backoff(failures), signal);
      failures += 1;
    }
  }
  return null;
}

/** Stops every session, and gives them a moment to end. */
async function endAll(active: Active, wait: Wait): Promise<void> {
  for (const run of active.values()) run.stop.abort();
  const enough = new AbortController();
  await Promise.race([
    Promise.allSettled([...active.values()].map((run) => run.done)),
    wait(8000, enough.signal),
  ]);
  enough.abort();
}

/** Runs until `signal` is aborted; throws when it can't go on. */
export async function runBridge(options: BridgeOptions, signal: AbortSignal): Promise<void> {
  const wait: Wait = options.wait ?? sleep;
  const active: Active = new Map();

  const start = (job: Job): void => {
    if (active.has(job.id)) return;
    const stop = new AbortController();
    const done = workOn(options, wait, job, stop.signal, signal).finally(() => active.delete(job.id));
    active.set(job.id, { stop, done });
  };

  try {
    while (!signal.aborted) {
      const asked = Date.now();
      const inbox = await nextInbox(options, wait, active, signal);
      if (!inbox) break;
      for (const id of inbox.stop) active.get(id)?.stop.abort();
      for (const job of inbox.runs) start(job);
      // Also after a stop: a session takes a moment to end.
      if (inbox.runs.length === 0) await wait(spacing(asked), signal);
    }
  } finally {
    await endAll(active, wait);
  }
}
