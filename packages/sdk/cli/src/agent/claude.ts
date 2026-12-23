/** Starts Claude Code for one message and reads its reply. */

import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CliError } from '../errors.js';
import type { Holder } from './bridge-api.js';
import { PERMISSION_TOOL, SERVER_NAME } from './permission-server.js';

/** `bypassPermissions` is left out on purpose: a chat must never run unasked. */
export const PERMISSION_MODES = ['manual', 'acceptEdits', 'auto', 'plan', 'dontAsk'] as const;
export type PermissionMode = (typeof PERMISSION_MODES)[number];

/** A program and the arguments that come before ours. */
export interface Program {
  command: string;
  args: string[];
}

/**
 * Claude Code as a program that starts without a shell: what someone writes
 * in a chat must never be read as shell syntax. On Windows an npm install is
 * a `.cmd` script, which only a shell can start, so what it wraps is used.
 */
export function findClaude(
  explicit: string | undefined,
  path = process.env.PATH ?? '',
  platform: NodeJS.Platform = process.platform,
): Program {
  if (explicit) {
    const file = resolve(explicit);
    const program = existsSync(file) ? asProgram(file, platform) : null;
    if (!program) throw new CliError(`Can't start Claude Code from ${file}.`);
    return program;
  }
  const names = platform === 'win32' ? ['claude.exe', 'claude.cmd'] : ['claude'];
  for (const dir of path.split(delimiter).filter(Boolean)) {
    for (const name of names) {
      const file = join(dir, name);
      const program = existsSync(file) ? asProgram(file, platform) : null;
      if (program) return program;
    }
  }
  throw new CliError(
    'Claude Code is not installed, or not on your PATH.\n' +
      'Install it from https://claude.com/claude-code, or pass --claude <path>.',
  );
}

function asProgram(file: string, platform: NodeJS.Platform): Program | null {
  const ext = extname(file).toLowerCase();
  if (ext === '.js' || ext === '.mjs') return { command: process.execPath, args: [file] };
  if (platform !== 'win32' || (ext !== '.cmd' && ext !== '.bat' && ext !== '.ps1')) {
    return { command: file, args: [] };
  }
  const home = join(dirname(file), 'node_modules', '@anthropic-ai', 'claude-code');
  const exe = join(home, 'bin', 'claude.exe');
  if (existsSync(exe)) return { command: exe, args: [] };
  const script = join(home, 'cli.js');
  return existsSync(script) ? { command: process.execPath, args: [script] } : null;
}

export interface Turn {
  prompt: string;
  systemPrompt: string;
  cwd: string;
  sessionId: string;
  /** Continue the session instead of starting it. */
  resume: boolean;
  name: string;
  mode: PermissionMode;
  model?: string;
  runId: string;
}

export interface TurnResult {
  ok: boolean;
  text: string;
  turns?: number;
  /** The session to continue is not on this computer (any more). */
  sessionGone: boolean;
}

export function claudeArgs(turn: Turn, mcpConfig: string): string[] {
  return [
    '--print',
    '--output-format',
    'json',
    turn.resume ? '--resume' : '--session-id',
    turn.sessionId,
    '--name',
    turn.name,
    // Always given: without it the person's own default could be to skip
    // every question.
    '--permission-mode',
    turn.mode,
    '--permission-prompt-tool',
    PERMISSION_TOOL,
    '--mcp-config',
    mcpConfig,
    '--append-system-prompt',
    turn.systemPrompt,
    // It would wait for an answer in a terminal nobody looks at.
    '--disallowedTools',
    'AskUserQuestion',
    ...(turn.model ? ['--model', turn.model] : []),
  ];
}

/** What Claude Code sets for its own children: this is not one of them. */
const NESTED = [
  'CLAUDECODE',
  'CLAUDE_CODE_CHILD_NOTES_DIR',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_HOST_SESSION_ID',
  'CLAUDE_CODE_MESSAGING_SOCKET',
  'CLAUDE_CODE_MESSAGING_TOKEN',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_PID',
];
/** An approval may take a night. */
const APPROVAL_WAIT_MS = String(7 * 24 * 60 * 60 * 1000);

export function childEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env };
  for (const name of NESTED) delete out[name];
  out.MCP_TOOL_TIMEOUT = APPROVAL_WAIT_MS;
  out.CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT = APPROVAL_WAIT_MS;
  return out;
}

/** Whether Claude Code says nobody is signed in; `false` when it can't tell. */
export function isSignedOut(program: Program): Promise<boolean> {
  return new Promise((done) => {
    execFile(
      program.command,
      [...program.args, 'auth', 'status'],
      { env: childEnv(process.env), timeout: 15_000, windowsHide: true },
      (_error, stdout) => {
        try {
          done((JSON.parse(stdout) as { loggedIn?: unknown }).loggedIn === false);
        } catch {
          done(false);
        }
      },
    );
  });
}

/** The JSON result Claude Code prints, whatever else is around it. */
export function readResult(stdout: string, stderr: string, code: number | null): TurnResult {
  const sessionGone = /No conversation found with session ID/i.test(`${stdout}\n${stderr}`);
  for (const line of stdout.trim().split('\n').reverse()) {
    try {
      const parsed = JSON.parse(line) as {
        type?: string;
        is_error?: boolean;
        result?: unknown;
        errors?: unknown;
        subtype?: string;
        num_turns?: number;
      };
      if (parsed.type !== 'result') continue;
      const ok = parsed.is_error !== true && code === 0;
      const errors = Array.isArray(parsed.errors) ? parsed.errors.map(String).join('\n') : '';
      const text = typeof parsed.result === 'string' ? parsed.result : '';
      return {
        ok,
        text: ok ? text : text || errors || parsed.subtype || 'Claude Code stopped with an error',
        turns: parsed.num_turns,
        sessionGone,
      };
    } catch {
      // Not the result.
    }
  }
  const last = stderr.trim().split('\n').slice(-5).join('\n');
  return { ok: false, text: last || `Claude Code stopped with code ${code ?? 'unknown'}`, sessionGone };
}

/** Stop a session and everything it started. */
export function killTree(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    const taskkill = join(process.env.SystemRoot ?? String.raw`C:\Windows`, 'System32', 'taskkill.exe');
    spawn(taskkill, ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on(
      'error',
      () => child.kill(),
    );
    return;
  }
  const { pid } = child;
  const signal = (name: NodeJS.Signals): void => {
    try {
      process.kill(-pid, name);
    } catch {
      // Already gone.
    }
  };
  signal('SIGTERM');
  setTimeout(() => signal('SIGKILL'), 5000).unref();
}

/** Run one turn. Aborting `signal` stops it. */
export async function runTurn(program: Program, turn: Turn, holder: Holder, signal: AbortSignal): Promise<TurnResult> {
  const dir = mkdtempSync(join(tmpdir(), 'weld-agent-'));
  try {
    // Which run the questions are for. The key stays in `weld login`'s file.
    const mcpConfig = join(dir, 'mcp.json');
    writeFileSync(
      mcpConfig,
      JSON.stringify({
        mcpServers: {
          [SERVER_NAME]: {
            type: 'stdio',
            command: process.execPath,
            args: [fileURLToPath(new URL('../cli.js', import.meta.url)), 'agent', 'approvals'],
            env: {
              WELD_AGENT_ID: holder.agentId,
              WELD_BRIDGE_ID: holder.bridgeId,
              WELD_RUN_ID: turn.runId,
            },
          },
        },
      }),
      { mode: 0o600 },
    );
    return await new Promise<TurnResult>((done) => {
      const child = spawn(program.command, [...program.args, ...claudeArgs(turn, mcpConfig)], {
        cwd: turn.cwd,
        env: childEnv(process.env),
        stdio: ['pipe', 'pipe', 'pipe'],
        shell: false,
        windowsHide: true,
        // Its own process group, so stopping it reaches what it started.
        detached: process.platform !== 'win32',
      });
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
        stdout += chunk;
      });
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
        stderr = (stderr + chunk).slice(-20_000);
      });
      const stop = (): void => killTree(child);
      signal.addEventListener('abort', stop, { once: true });
      if (signal.aborted) stop();
      child.on('error', (cause) => {
        signal.removeEventListener('abort', stop);
        done({ ok: false, text: `Claude Code did not start: ${cause.message}`, sessionGone: false });
      });
      child.on('close', (code) => {
        signal.removeEventListener('abort', stop);
        done(readResult(stdout, stderr, code));
      });
      // On stdin, so its length and its characters don't matter.
      child.stdin.on('error', () => undefined);
      child.stdin.end(turn.prompt);
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
