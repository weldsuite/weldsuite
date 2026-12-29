
import { Zap, Clock, Globe, MousePointerClick, GitMerge, Plug, Code, Rss } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n/provider';
import { Button } from '@/components/ui/button';
import type { ComponentType } from 'react';

type TriggerType =
  | 'entity_event'
  | 'integration_event'
  | 'schedule'
  | 'workflow_complete'
  | 'webhook'
  | 'feed'
  | 'manual'
  | 'api';

interface TriggerTileProps {
  icon: ComponentType<{ className?: string }>;
  title: string;
  description: string;
  onClick: () => void;
  iconClassName?: string;
  iconBgClassName?: string;
}

function TriggerTile({ icon: Icon, title, description, onClick, iconClassName, iconBgClassName }: Readonly<TriggerTileProps>) {
  return (
    <Button
      type="button"
      variant="ghost"
      onClick={onClick}
      className={cn(
        // Override Button defaults (h-9, whitespace-nowrap) so the multi-line
        // card layout isn't crushed into a single-line control.
        'h-auto w-full whitespace-normal justify-start',
        'flex flex-col items-start gap-3 rounded-lg border bg-card p-4 text-left',
        'transition-all hover:border-foreground/20 hover:shadow-sm hover:bg-accent/40',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
      )}
    >
      <div className={cn('flex size-10 shrink-0 items-center justify-center rounded-md', iconBgClassName)}>
        <Icon className={cn('size-5', iconClassName)} />
      </div>
      <div className="min-w-0 space-y-1">
        <p className="text-sm font-semibold leading-snug">{title}</p>
        <p className="text-xs text-muted-foreground leading-relaxed">{description}</p>
      </div>
    </Button>
  );
}

interface TriggerEmptyStateProps {
  onSelectType: (type: TriggerType) => void;
  /** Only show these trigger types (all when omitted). */
  allowedTypes?: readonly string[];
}

export function TriggerEmptyState({ onSelectType, allowedTypes }: Readonly<TriggerEmptyStateProps>) {
  const { t } = useI18n();
  const tes = t.weldconnect.triggerEmptyState;
  const show = (type: TriggerType) => !allowedTypes || allowedTypes.includes(type);

  return (
    // Centred while it fits; `min-h-full` inside a scroller keeps the heading reachable when it does not.
    <div className="h-full w-full overflow-y-auto">
      <div className="flex min-h-full items-center justify-center p-4 pb-24 sm:p-8 sm:pb-24">
        <div className="w-full max-w-2xl space-y-6">
          <div className="text-center space-y-1.5">
            <h2 className="text-base font-semibold">{tes.title}</h2>
            <p className="text-sm text-muted-foreground">{tes.subtitle}</p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {show('entity_event') && (
              <TriggerTile
                icon={Zap}
                title={tes.entityEvent}
                description={tes.entityEventDesc}
                onClick={() => onSelectType('entity_event')}
                iconClassName="text-purple-600 dark:text-purple-400"
                iconBgClassName="bg-purple-100 dark:bg-purple-900/30"
              />
            )}
            {show('integration_event') && (
              <TriggerTile
                icon={Plug}
                title={tes.integrationEvent}
                description={tes.integrationEventDesc}
                onClick={() => onSelectType('integration_event')}
                iconClassName="text-indigo-600 dark:text-indigo-400"
                iconBgClassName="bg-indigo-100 dark:bg-indigo-900/30"
              />
            )}
            {show('schedule') && (
              <TriggerTile
                icon={Clock}
                title={tes.schedule}
                description={tes.scheduleDesc}
                onClick={() => onSelectType('schedule')}
                iconClassName="text-blue-600 dark:text-blue-400"
                iconBgClassName="bg-blue-100 dark:bg-blue-900/30"
              />
            )}
            {show('workflow_complete') && (
              <TriggerTile
                icon={GitMerge}
                title={tes.workflowComplete}
                description={tes.workflowCompleteDesc}
                onClick={() => onSelectType('workflow_complete')}
                iconClassName="text-orange-600 dark:text-orange-400"
                iconBgClassName="bg-orange-100 dark:bg-orange-900/30"
              />
            )}
            {show('webhook') && (
              <TriggerTile
                icon={Globe}
                title={tes.webhook}
                description={tes.webhookDesc}
                onClick={() => onSelectType('webhook')}
                iconClassName="text-emerald-600 dark:text-emerald-400"
                iconBgClassName="bg-emerald-100 dark:bg-emerald-900/30"
              />
            )}
            {show('feed') && (
              <TriggerTile
                icon={Rss}
                title={tes.feed}
                description={tes.feedDesc}
                onClick={() => onSelectType('feed')}
                iconClassName="text-amber-600 dark:text-amber-400"
                iconBgClassName="bg-amber-100 dark:bg-amber-900/30"
              />
            )}
            {show('manual') && (
              <TriggerTile
                icon={MousePointerClick}
                title={tes.manual}
                description={tes.manualDesc}
                onClick={() => onSelectType('manual')}
                iconClassName="text-gray-600 dark:text-gray-400"
                iconBgClassName="bg-gray-100 dark:bg-gray-800/30"
              />
            )}
            {show('api') && (
              <TriggerTile
                icon={Code}
                title={tes.api}
                description={tes.apiDesc}
                onClick={() => onSelectType('api')}
                iconClassName="text-teal-600 dark:text-teal-400"
                iconBgClassName="bg-teal-100 dark:bg-teal-900/30"
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
