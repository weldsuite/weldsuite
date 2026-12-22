import { randomUUID } from 'node:crypto';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { hostname } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { ApiError, loadConfig } from '../api.js';
import { flagBool, flagString, type ParsedArgs } from '../args.js';
import * as api from '../agent/bridge-api.js';
import { runBridge } from '../agent/bridge.js';
import { findClaude, isSignedOut, PERMISSION_MODES, runTurn, type PermissionMode, type TurnResult } from '../agent/claude.js';
import { cut, jobPrompt, systemPrompt, type Job } from '../agent/prompt.js';
import { chatWorktree, repositoryOf, Sessions, worktreesOf } from '../agent/workspace.js';
import { CliError } from '../errors.js';
import { bold, cyan, dim, info, success, warn } from '../log.js';

export const help = `${bold('weld agent connect')} — use Claude Code on this computer from WeldChat

Connects this folder to your own "Claude Code" agent in WeldSuite, and makes that
agent the first time. Mention it in any chat to give it work: every chat has its
own Claude Code session, and the replies are posted as the agent, not as you.
Keep the command running; Ctrl+C disconnects.

Only you can give it work. What needs permission is asked in the chat, where you
approve or reject it. Write "stop" to it to interrupt it.

Usage:
  ${cyan('weld agent connect')} [dir] [options]

Options:
  --name <name>             the agent's name when it is made (default: Claude Code)
  --permission-mode <mode>  ${PERMISSION_MODES.join(', ')}
                            (default: acceptEdits in a chat's own worktree, else manual)
  --no-worktree             work in the folder itself instead of a git worktree per chat
  --worktrees <dir>         where the worktrees go (default: next to the repository)
  --parallel <n>            chats worked on at the same time, 1 to 10 (default: 3)
  --model <model>           the model for Claude Code
  --claude <path>           Claude Code, when it is not on your PATH

Needs ${cyan('weld login')} and Claude Code, signed in. What your own Claude Code settings
allow without asking is not asked in the chat either.
`;

export function readMode(value: string | boolean | undefined, ownWorktree: boolean): PermissionMode {
  if (value === undefined) return ownWorktree ? 'acceptEdits' : 'manual';
  const mode = PERMISSION_MODES.find((known) => known === value);
  if (mode) return mode;
  if (value === 'bypassPermissions') {
    throw new CliError('bypassPermissions is not possible here: a chat must never run commands without asking.');
  }
  throw new CliError(`--permission-mode is one of ${PERMISSION_MODES.join(', ')}.`);
}

export function readParallel(value: string | boolean | undefined): number {
  if (value === undefined) return 3;
  const parallel = Number(value);
  if (typeof value !== 'string' || !Number.isInteger(parallel) || parallel < 1 || parallel > 10) {
    throw new CliError('--parallel is a number from 1 to 10.');
  }
  return parallel;
}

/** Why connecting was refused, in terms of what to do about it. */
function explained(cause: unknown): unknown {
  if (!(cause instanceof ApiError)) return cause;
  if (cause.status === 403) {
    return new CliError(
      `${cause.message}\n\nYour login may be from before this command existed: run ${cyan('weld login')} again.\n` +
        'If that does not help, ask a workspace admin for permission to use and create WeldAgent agents.',
    );
  }
  if (cause.status === 404) {
    return new CliError('This WeldSuite server does not have connected agents yet. Update it, or try again later.');
  }
  return cause;
}

export async function run(args: ParsedArgs): Promise<void> {
  const config = loadConfig();
  // `--no-worktree ./dir` reads as a value of the flag.
  const after = flagString(args.flags, 'no-worktree');
  const folder = resolve(args.positionals[0] ?? after ?? '.');
  if (!existsSync(folder) || !statSync(folder).isDirectory()) {
    throw new CliError(`${folder} is not a folder.`);
  }
  const root = realpathSync(folder);
  const repository = flagBool(args.flags, 'no-worktree') ? null : await repositoryOf(root);
  const mode = readMode(args.flags['permission-mode'], repository !== null);
  const parallel = readParallel(args.flags.parallel);
  const model = flagString(args.flags, 'model');
  const claude = findClaude(flagString(args.flags, 'claude'));
  const worktrees = repository ? resolve(flagString(args.flags, 'worktrees') ?? worktreesOf(repository)) : null;

  if (await isSignedOut(claude)) {
    throw new CliError(`Claude Code is not signed in. Run ${cyan('claude')} once, sign in, and try again.`);
  }

  const bridgeId = randomUUID();
  const computer = hostname().slice(0, 255) || 'computer';
  const { agent, created } = await api
    .connect(config, { bridgeId, computer, name: flagString(args.flags, 'name') })
    .catch((cause: unknown) => {
      throw explained(cause);
    });
  const holder = { agentId: agent.id, bridgeId };
  const sessions = new Sessions(`${agent.id} ${repository ?? root}`);

  success(created ? `Made the agent ${bold(agent.name)} and connected it.` : `Connected ${bold(agent.name)}.`);
  info(`Folder: ${root}`);
  info(worktrees ? `Each chat gets its own worktree in ${worktrees}` : 'All chats work in this folder.');
  info(`Permissions: ${mode}`);
  if (agent.status !== 'active') warn('The agent is paused. Activate it under Agents in WeldSuite.');
  info('');
  const mention = bold(`@${agent.name}`);
  info(`Mention ${mention} in a WeldChat chat to give it work. ${dim('Ctrl+C disconnects.')}`);
  info('');

  const work = async (job: Job, signal: AbortSignal): Promise<TurnResult> => {
    const known = sessions.get(job.channelId);
    let cwd = root;
    if (repository && worktrees) {
      const worktree = await chatWorktree(repository, worktrees, job.channelId);
      const inside = join(worktree, relative(realpathSync(repository), root));
      cwd = existsSync(inside) ? inside : worktree;
    }
    const turn = (sessionId: string, resume: boolean): Promise<TurnResult> => {
      // Kept before it runs: a stopped session can be continued too.
      sessions.set(job.channelId, { sessionId, cwd });
      return runTurn(
        claude,
        {
          prompt: jobPrompt(job),
          systemPrompt: systemPrompt(agent.name),
          cwd,
          sessionId,
          resume,
          name: cut(`WeldChat: ${job.text}`, 60),
          mode,
          model,
          runId: job.id,
        },
        holder,
        signal,
      );
    };
    // A session belongs to the folder it was started in.
    if (known && known.cwd === cwd) {
      const result = await turn(known.sessionId, true);
      if (!result.sessionGone || signal.aborted) return result;
    }
    return turn(randomUUID(), false);
  };

  const quit = new AbortController();
  const onSignal = (): void => {
    if (quit.signal.aborted) process.exit(130);
    info('\nDisconnecting…');
    quit.abort();
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  try {
    await runBridge(
      {
        api: {
          inbox: (active, capacity, signal) =>
            api.readInbox(config, { ...holder, computer, active, capacity }, signal),
          finish: (runId, outcome, text, turns) =>
            api.finish(config, runId, { ...holder, outcome, text, turns }),
        },
        work,
        parallel,
        log: { info, warn },
      },
      quit.signal,
    );
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    await api.disconnect(config, holder).catch(() => undefined);
  }
}
