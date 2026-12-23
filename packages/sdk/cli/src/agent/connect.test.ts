/** `weld agent connect` as a whole: a real server and program, both stand-ins. */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { run } from '../commands/agent-connect.js';
import { isTemporary, backoff, sleep, spacing } from './bridge-api.js';
import { ApiError } from '../errors.js';

/**
 * Stands in for Claude Code. It writes down how it was started, and does what
 * the message says: `ask` for a permission the way Claude Code does, `hang`
 * until it is stopped, `fail`, or reply. It forgets sessions named in `gone`.
 */
const PROGRAM = String.raw`
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
const args = process.argv.slice(2);
const dir = process.env.STAND_IN_DIR;
if (args[0] === 'auth') {
  console.log(JSON.stringify({ loggedIn: !existsSync(dir + '/signed-out') }));
  process.exit(0);
}
const value = (flag) => args[args.indexOf(flag) + 1];
const resumed = args.includes('--resume');
let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;
const order = prompt.trim().split('\n').at(-1);
appendFileSync(dir + '/turns.log', JSON.stringify({
  order, resumed, session: value(resumed ? '--resume' : '--session-id'), mode: value('--permission-mode'), cwd: process.cwd(),
}) + '\n');
const reply = (result, is_error = false) => {
  console.log(JSON.stringify({ type: 'result', is_error, result, num_turns: 1 }));
  process.exit(is_error ? 1 : 0);
};
if (resumed && existsSync(dir + '/gone')) {
  console.error('No conversation found with session ID: ' + value('--resume'));
  process.exit(1);
}
if (order === 'hang') setInterval(() => undefined, 1000);
else if (order === 'fail') reply('it broke', true);
else if (order === 'ask') {
  const { weldsuite, ...others } = JSON.parse(readFileSync(value('--mcp-config'), 'utf8')).mcpServers;
  const server = weldsuite ?? Object.values(others)[0];
  const child = spawn(server.command, server.args, { env: { ...process.env, ...server.env }, stdio: ['pipe', 'pipe', 'inherit'] });
  const send = (message) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  createInterface({ input: child.stdout }).on('line', (line) => {
    const message = JSON.parse(line);
    if (message.id !== 2) return;
    child.on('close', () => reply(JSON.parse(message.result.content[0].text).behavior));
    child.stdin.end();
  });
  send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  send({ id: 2, method: 'tools/call', params: { name: 'ask', arguments: { tool_name: 'Bash', input: { command: 'ls' } } } });
} else reply('did ' + order);
`;

interface Call {
  path: string;
  key: string | undefined;
  body: Record<string, unknown>;
}
type Answer = { status?: number; data?: unknown; error?: { code: string; message: string } };

const names = ['WELD_API_KEY', 'WELD_API_URL', 'XDG_CONFIG_HOME', 'STAND_IN_DIR'] as const;
const saved = names.map((name) => [name, process.env[name]] as const);
let dir: string;
let program: string;
let server: Server;
let calls: Call[] = [];
let answer: (call: Call) => Answer | Promise<Answer> = () => ({ status: 404 });

before(async () => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'weld-connect-test-')));
  program = join(dir, 'claude.mjs');
  writeFileSync(program, PROGRAM);
  server = createServer(async (request, response) => {
    let text = '';
    for await (const chunk of request) text += chunk;
    const call = {
      path: `${request.method} ${request.url}`,
      key: request.headers.authorization,
      body: text ? (JSON.parse(text) as Record<string, unknown>) : {},
    };
    calls.push(call);
    const { status = 200, ...body } = await answer(call);
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(status === 204 ? undefined : JSON.stringify(body));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  process.env.WELD_API_KEY = 'wsk_test';
  process.env.WELD_API_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.XDG_CONFIG_HOME = join(dir, 'config');
});

beforeEach(() => {
  calls = [];
});

after(async () => {
  for (const [name, value] of saved) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

function project(name: string): string {
  const folder = join(dir, name);
  mkdirSync(folder);
  process.env.STAND_IN_DIR = folder;
  return folder;
}

const connected = { data: { agent: { id: 'agt_1', name: 'Claude Code', status: 'active' }, created: true } };
const inbox = (runs: unknown[] = [], stop: string[] = []): Answer => ({ data: { runs, stop, paused: false } });
const job = (id: string, text: string): unknown => ({
  id, channelId: 'chn_1', text, author: 'Ann', attachments: [], room: 'Task: x', earlier: [],
});

/** Give the messages one after the other, then press Ctrl+C. */
async function connect(folder: string, orders: string[], flags: Record<string, string | boolean> = {}): Promise<void> {
  const others = new Set(process.listeners('SIGTERM'));
  const press = (): void => {
    for (const listener of process.listeners('SIGTERM')) if (!others.has(listener)) listener('SIGTERM');
  };
  const waiting = orders.map((order, index) => job(`run_${index}`, order));
  let reads = 0;
  answer = async ({ path, body }) => {
    if (path.endsWith('/connect')) return connected;
    if (path.endsWith('/disconnect') || path.endsWith('/finish')) return { status: 204 };
    if (path.endsWith('/run_0/approvals')) return { data: { id: 'apr_1', status: 'pending' } };
    if (path.endsWith('/approvals')) return { data: { id: 'apr_2', status: 'rejected' } };
    if (path.endsWith('/approvals/apr_1')) return { data: { id: 'apr_1', status: 'approved' } };
    await new Promise((resolve) => setTimeout(resolve, 20));
    const [active] = body.active as string[];
    if (active) {
      const hangs = orders[Number(active.slice(4))] === 'hang' && turns(folder).some((turn) => turn.order === 'hang');
      return inbox([], hangs ? [active] : []);
    }
    const next = waiting.shift();
    if (next) return inbox([next]);
    reads += 1;
    if (reads === 1) press();
    return inbox();
  };
  await run({ positionals: [folder], flags: { claude: program, ...flags } });
}

interface Started {
  order: string;
  resumed: boolean;
  session: string;
  mode: string;
  cwd: string;
}
function turns(folder: string): Started[] {
  try {
    const log = readFileSync(join(folder, 'turns.log'), 'utf8');
    return log.trim().split('\n').map((line) => JSON.parse(line) as Started);
  } catch {
    return [];
  }
}
const finished = (): unknown[] =>
  calls.filter(({ path }) => path.endsWith('/finish')).map(({ body }) => [body.outcome, body.text]);

test('a chat keeps its session, asks for permission and can be stopped', { timeout: 60_000 }, async () => {
  const folder = project('plain');
  await connect(folder, ['ask', 'ask', 'hang', 'fail'], { 'no-worktree': true });

  assert.deepEqual(finished(), [
    ['done', 'allow'],
    ['done', 'deny'],
    ['stopped', undefined],
    ['failed', 'it broke'],
  ]);
  const started = turns(folder);
  assert.deepEqual(started.map(({ resumed }) => resumed), [false, true, true, true]);
  assert.equal(new Set(started.map(({ session }) => session)).size, 1);
  assert.ok(started.every(({ mode, cwd }) => mode === 'manual' && realpathSync(cwd) === folder));

  const asked = calls.find(({ path }) => path.endsWith('/run_0/approvals'));
  assert.equal(asked?.body.agentId, 'agt_1');
  assert.equal(asked?.body.bridgeId, calls[0]?.body.bridgeId, 'asked by the bridge that holds the agent');
  assert.match(String(asked?.body.detail), /ls/);
  assert.ok(calls.every(({ key }) => key === 'Bearer wsk_test'));
  assert.equal(calls.at(-1)?.path, 'POST /v1/agent-bridge/disconnect');
});

test('a lost session starts again, in the worktree of the chat', { timeout: 60_000 }, async () => {
  const folder = project('repository');
  const git = (...args: string[]): Buffer => execFileSync('git', args, { cwd: folder });
  git('init', '-q');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'x');
  await connect(folder, ['one']);
  writeFileSync(join(folder, 'gone'), '');
  await connect(folder, ['two']);

  const started = turns(folder);
  assert.deepEqual(started.map(({ order, resumed }) => [order, resumed]), [['one', false], ['two', true], ['two', false]]);
  assert.equal(started[1]?.session, started[0]?.session);
  assert.notEqual(started[2]?.session, started[0]?.session);
  assert.ok(started.every(({ mode, cwd }) => mode === 'acceptEdits' && realpathSync(cwd) !== folder));
  assert.deepEqual(finished(), [['done', 'did one'], ['done', 'did two']]);
});

test('what keeps it from connecting is explained', async () => {
  const folder = project('refused');
  const refuse = (status: number): void => {
    answer = () => ({ status, error: { code: 'NO', message: 'refused' } });
  };
  const start = (): Promise<void> => run({ positionals: [folder], flags: { claude: program } });
  refuse(403);
  await assert.rejects(start(), /weld login/);
  refuse(404);
  await assert.rejects(start(), /does not have connected agents yet/);
  refuse(500);
  await assert.rejects(start(), /refused/);
  calls = [];
  writeFileSync(join(folder, 'signed-out'), '');
  await assert.rejects(start(), /not signed in/);
  await assert.rejects(run({ positionals: [join(folder, 'missing')], flags: {} }), /is not a folder/);
  assert.deepEqual(calls, []);
});

test('waiting backs off and ends when aborted', async () => {
  assert.equal(isTemporary(new Error('offline')), true);
  assert.equal(isTemporary(new ApiError('', '', 429)), true);
  assert.equal(isTemporary(new ApiError('', '', 403)), false);
  assert.deepEqual([backoff(0), backoff(2), backoff(9)], [1000, 4000, 30_000]);
  assert.equal(spacing(Date.now() - 5000), 0);
  const quit = new AbortController();
  const waiting = sleep(60_000, quit.signal);
  quit.abort();
  await waiting;
  await sleep(60_000, quit.signal);
});
