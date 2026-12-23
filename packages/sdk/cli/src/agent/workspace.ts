/** Where a chat's session works, and which session it is. */

import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { configDir } from '../credentials.js';
import { CliError } from '../errors.js';

const run = promisify(execFile);

async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run('git', args, { cwd, windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  return stdout.trim();
}

/** The repository `dir` is in, or null. */
export async function repositoryOf(dir: string): Promise<string | null> {
  try {
    return await git(dir, 'rev-parse', '--show-toplevel');
  } catch {
    return null;
  }
}

/** A chat id as a branch and folder name. */
export function slug(channelId: string): string {
  return channelId.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'chat';
}

/** Next to the repository, so on the same disk and not inside it. */
export function worktreesOf(repository: string): string {
  return join(dirname(repository), `${basename(repository)}.weld-worktrees`);
}

/** The chat's own worktree of `repository`, made from its current commit. */
export async function chatWorktree(repository: string, parent: string, channelId: string): Promise<string> {
  const name = slug(channelId);
  const dir = join(parent, name);
  if (existsSync(join(dir, '.git'))) return dir;
  mkdirSync(parent, { recursive: true });
  const branch = `weld/${name}`;
  try {
    await git(repository, 'worktree', 'prune');
    const known = await git(repository, 'branch', '--list', branch);
    await (known
      ? git(repository, 'worktree', 'add', dir, branch)
      : git(repository, 'worktree', 'add', '-b', branch, dir));
  } catch (cause) {
    const detail = (cause as { stderr?: string }).stderr?.trim() || String(cause);
    throw new CliError(`Could not make a git worktree for this chat: ${detail}`);
  }
  return dir;
}

export interface ChatSession {
  sessionId: string;
  cwd: string;
}

/**
 * Which Claude Code session belongs to which chat, per folder the bridge runs
 * in: the same chat asked in another project is another session.
 */
export class Sessions {
  private readonly chats: Record<string, ChatSession>;

  constructor(
    private readonly scope: string,
    private readonly path = join(configDir(), 'agent-sessions.json'),
  ) {
    this.chats = this.load();
  }

  private load(): Record<string, ChatSession> {
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.path, 'utf8'));
      return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, ChatSession>) : {};
    } catch {
      return {}; // None yet, or unreadable: chats start a new session.
    }
  }

  private key(channelId: string): string {
    return `${this.scope}\n${channelId}`;
  }

  get(channelId: string): ChatSession | undefined {
    return this.chats[this.key(channelId)];
  }

  set(channelId: string, session: ChatSession): void {
    this.chats[this.key(channelId)] = session;
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
    const tmp = `${this.path}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(this.chats, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
    renameSync(tmp, this.path);
  }
}
