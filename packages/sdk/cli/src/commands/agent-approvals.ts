import { loadConfig } from '../api.js';
import { askApproval, readApproval } from '../agent/bridge-api.js';
import { serve } from '../agent/permission-server.js';
import { CliError } from '../errors.js';

export const help = `weld agent approvals — used by weld agent connect; not meant to be run by hand
`;

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new CliError('weld agent connect starts this by itself.');
  return value;
}

export async function run(): Promise<void> {
  const config = loadConfig();
  const holder = { agentId: required('WELD_AGENT_ID'), bridgeId: required('WELD_BRIDGE_ID') };
  const runId = required('WELD_RUN_ID');
  await serve(
    {
      ask: (toolName, label, detail) => askApproval(config, runId, { ...holder, toolName, label, detail }),
      read: (id) => readApproval(config, id),
    },
    process.stdin,
    process.stdout,
  );
  // Claude Code is gone: an approval still being waited for is moot.
  process.exit(0);
}
