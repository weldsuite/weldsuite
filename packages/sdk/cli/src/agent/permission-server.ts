/**
 * The MCP server Claude Code asks for permission (`--permission-prompt-tool`):
 * its one tool puts the question in the WeldSuite chat and waits for the
 * owner's answer. Line-delimited JSON-RPC on stdin and stdout, so nothing
 * else may write to stdout here.
 *
 * Whatever goes wrong, the answer is "deny".
 */

import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { ApiError } from '../errors.js';
import { backoff, isTemporary, sleep, spacing, type Approval } from './bridge-api.js';
import { approvalText } from './prompt.js';

export const SERVER_NAME = 'weldsuite_approvals';
export const TOOL_NAME = 'ask';
/** How Claude Code names the tool. */
export const PERMISSION_TOOL = `mcp__${SERVER_NAME}__${TOOL_NAME}`;

/** The server's limit; a longer action is refused, never shown in part. */
const MAX_DETAIL = 12_000;
/** Claude Code gives up on a silent tool; this keeps it waiting. */
const PROGRESS_EVERY_MS = 20_000;

export interface Approver {
  ask(toolName: string, label: string, detail: string): Promise<Approval>;
  read(id: string): Promise<Approval>;
}

export type Verdict =
  | { behavior: 'allow'; updatedInput: Record<string, unknown> }
  | { behavior: 'deny'; message: string };

function deny(message: string): Verdict {
  return { behavior: 'deny', message };
}

/** Waits for the owner's answer, however long it takes; throws when it can't come any more. */
async function decided(
  approver: Approver,
  asked: Approval,
  wait: (ms: number) => Promise<void>,
): Promise<Approval> {
  let approval = asked;
  let failures = 0;
  while (approval.status === 'pending') {
    const since = Date.now();
    try {
      approval = await approver.read(approval.id);
      failures = 0;
      if (approval.status === 'pending') await wait(spacing(since));
    } catch (cause) {
      if (!isTemporary(cause)) throw cause;
      await wait(backoff(failures));
      failures += 1;
    }
  }
  return approval;
}

export async function decide(
  approver: Approver,
  tool: string,
  input: Record<string, unknown>,
  wait: (ms: number) => Promise<void> = sleep,
): Promise<Verdict> {
  const { label, detail } = approvalText(tool, input);
  if ([...detail].length > MAX_DETAIL) {
    return deny('This is too long to show for approval in the chat. Split it into smaller steps.');
  }
  let approval: Approval;
  try {
    approval = await approver.ask(tool, label, detail);
  } catch (cause) {
    return deny(`Could not ask for approval: ${cause instanceof Error ? cause.message : String(cause)}`);
  }
  try {
    approval = await decided(approver, approval, wait);
  } catch (cause) {
    return deny(`The approval is gone: ${cause instanceof ApiError ? cause.message : String(cause)}`);
  }
  if (approval.status === 'approved') return { behavior: 'allow', updatedInput: input };
  return deny(approval.reason?.trim() || 'Your owner rejected this in the chat.');
}

interface Request {
  id?: string | number | null;
  method?: string;
  params?: {
    protocolVersion?: string;
    name?: string;
    arguments?: { tool_name?: unknown; input?: unknown };
    _meta?: { progressToken?: string | number };
  };
}

const TOOL = {
  name: TOOL_NAME,
  description: 'Asks the owner of this session for permission, in the WeldSuite chat.',
  inputSchema: {
    type: 'object',
    properties: {
      tool_name: { type: 'string' },
      input: { type: 'object' },
      tool_use_id: { type: 'string' },
    },
    required: ['tool_name', 'input'],
  },
};

/** Serve until stdin closes. */
export async function serve(approver: Approver, stdin: Readable, stdout: Writable): Promise<void> {
  const send = (message: Record<string, unknown>): void => {
    stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  };

  const call = async (request: Request): Promise<void> => {
    const { tool_name: tool, input } = request.params?.arguments ?? {};
    const token = request.params?._meta?.progressToken;
    let progress = 0;
    const timer = setInterval(() => {
      if (token === undefined) return;
      progress += 1;
      send({
        method: 'notifications/progress',
        params: { progressToken: token, progress, message: 'Waiting for approval in the chat' },
      });
    }, PROGRESS_EVERY_MS);
    try {
      const known = typeof tool === 'string' && typeof input === 'object' && input !== null;
      const verdict = known
        ? await decide(approver, tool, input as Record<string, unknown>)
        : deny('The permission request was not understood.');
      send({ id: request.id, result: { content: [{ type: 'text', text: JSON.stringify(verdict) }] } });
    } finally {
      clearInterval(timer);
    }
  };

  for await (const line of createInterface({ input: stdin })) {
    if (!line.trim()) continue;
    let request: Request;
    try {
      request = JSON.parse(line) as Request;
    } catch {
      continue;
    }
    if (request.id === undefined || request.id === null) continue; // a notification
    switch (request.method) {
      case 'initialize':
        send({
          id: request.id,
          result: {
            protocolVersion: request.params?.protocolVersion ?? '2025-06-18',
            capabilities: { tools: {} },
            serverInfo: { name: SERVER_NAME, version: '1' },
          },
        });
        break;
      case 'ping':
        send({ id: request.id, result: {} });
        break;
      case 'tools/list':
        send({ id: request.id, result: { tools: [TOOL] } });
        break;
      case 'tools/call':
        // Not awaited: Claude Code may ask about two tools at once.
        void call(request).catch(() => {
          send({ id: request.id, error: { code: -32603, message: 'Asking for approval failed' } });
        });
        break;
      default:
        send({ id: request.id, error: { code: -32601, message: 'Unknown method' } });
    }
  }
}
