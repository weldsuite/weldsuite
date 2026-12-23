'use client';

import { getTranslations } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { useAuth } from '@/lib/auth';
import { useAgentConnection, type AgentWithRuns } from '@/hooks/queries/use-agent-queries';
import { CommandLine, CONNECT_COMMAND } from './connect-claude-code';

/**
 * A connected agent's page: whether its computer is there and how to use it.
 * There is no chat here, because it works in WeldChat, where each chat is a
 * session of its own.
 */
export function ConnectedAgentPanel({ agent }: Readonly<{ agent: AgentWithRuns }>) {
  const t = getTranslations('common').agents.connected;
  const { userId } = useAuth();
  const { data } = useAgentConnection(agent.id);
  const connection = data ?? agent.connection;
  const online = connection?.online ?? false;
  const own = agent.ownerId !== null && agent.ownerId === userId;
  const onlineLabel = connection?.computer ? t.onlineFrom.replace('{computer}', connection.computer) : t.online;

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-2xl space-y-6 px-4 py-8 sm:px-6">
        <section className="space-y-3 rounded-xl border bg-card p-4">
          <p role="status" className="flex items-center gap-2 text-sm font-medium">
            <span
              aria-hidden
              className={cn('h-2 w-2 shrink-0 rounded-full', online ? 'bg-emerald-500' : 'bg-muted-foreground')}
            />
            {online ? onlineLabel : t.offline}
          </p>
          {agent.status !== 'active' && <p className="text-sm text-muted-foreground">{t.paused}</p>}
          {own && !online && (
            <div className="space-y-1.5">
              <p className="text-sm text-muted-foreground">{t.offlineHint}</p>
              <CommandLine command={CONNECT_COMMAND} />
            </div>
          )}
        </section>

        {own ? (
          <section className="space-y-2">
            <h2 className="text-sm font-medium">{t.howTitle}</h2>
            <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-muted-foreground">
              <li>{t.howMention.replace('{name}', agent.name)}</li>
              <li>{t.howApprove}</li>
              <li>{t.howStop}</li>
            </ul>
          </section>
        ) : (
          <p className="text-sm leading-relaxed text-muted-foreground">{t.onlyOwner}</p>
        )}
      </div>
    </div>
  );
}
