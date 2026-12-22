import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { AgentWithRuns } from '@/hooks/queries/use-agent-queries';

const state = vi.hoisted(() => ({ connection: null as { online: boolean; computer: string | null } | null }));

vi.mock('@/lib/i18n', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { getTranslations: (ns: keyof typeof english) => english[ns] };
});
vi.mock('@/lib/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth')>()),
  useAuth: () => ({ userId: 'user_me' }),
}));
vi.mock('@/hooks/queries/use-agent-queries', () => ({ useAgentConnection: () => ({ data: state.connection }) }));

import { agentBadge, agentNeedsSetup, runsHere } from './agent-state';
import { ConnectClaudeCodeDialog, loginCommand } from './connect-claude-code';
import { ConnectedAgentPanel } from './connected-agent-panel';
import { settingsTabsOf } from './settings/agent-settings-sheet';

const agent = (patch: Partial<AgentWithRuns> = {}): AgentWithRuns =>
  ({ id: 'agt_1', name: 'Claude Code', status: 'active', systemPrompt: '', connected: true, ownerId: 'user_me', ...patch }) as AgentWithRuns;

beforeEach(() => {
  state.connection = null;
});

describe('a connected agent', () => {
  it('is never "being set up", and does not run here', () => {
    expect(agentNeedsSetup(agent())).toBe(false);
    expect(agentBadge(agent())).toBe('active');
    expect(runsHere(agent())).toBe(false);
    expect(settingsTabsOf(agent())).toEqual(['general', 'activity']);
  });

  it('shows its owner how to connect it while it is offline', () => {
    state.connection = { online: false, computer: null };
    render(<ConnectedAgentPanel agent={agent()} />);
    expect(screen.getByText('Not connected')).toBeTruthy();
    expect(screen.getByText('weld agent connect')).toBeTruthy();
  });

  it('names the computer once connected', () => {
    state.connection = { online: true, computer: 'DESK-1' };
    render(<ConnectedAgentPanel agent={agent()} />);
    expect(screen.getByText('Connected from DESK-1')).toBeTruthy();
    expect(screen.queryByText('weld agent connect')).toBeNull();
  });

  it('tells others that only its owner can use it', () => {
    render(<ConnectedAgentPanel agent={agent({ ownerId: 'user_other' })} />);
    expect(screen.getByText(/only its owner can give it work/)).toBeTruthy();
    expect(screen.queryByText('weld agent connect')).toBeNull();
  });
});

describe('connecting', () => {
  it('names the server only when the CLI would not find it', () => {
    expect(loginCommand('https://api.weldsuite.eu', 'https://app.weldsuite.eu')).toBe('weld login');
    // The live install publishes no API address of its own.
    expect(loginCommand('https://app.weldsuite.eu', 'https://app.weldsuite.eu')).toBe('weld login');
    expect(loginCommand('https://api.acme.test', 'https://app.acme.test')).toBe(
      'weld login --api-url https://api.acme.test --login-url https://app.acme.test',
    );
  });

  it('gives each command a copy button that says what it copies', () => {
    render(<ConnectClaudeCodeDialog open onOpenChange={() => undefined} />);
    expect(screen.getByRole('button', { name: 'Copy command: npm install -g @weldsuite/cli' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy command: weld agent connect' })).toBeTruthy();
  });
});
