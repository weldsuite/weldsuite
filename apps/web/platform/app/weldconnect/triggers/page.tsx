
import { ConnectTriggersSkeleton } from '@/app/weldconnect/skeletons';
import { useI18n } from '@/lib/i18n/provider';
import { useTriggerTypes, useEntityEvents } from '@/hooks/queries/use-automation-queries';
import { localizeEntityEvents } from '@/components/workflow-editor/lib/entity-event-labels';
import { localizeTriggerTypes } from '../lib/localize-catalog';
import { TriggersClient } from './triggers-client';

function humanizeEventType(eventType: string): string {
  return eventType.charAt(0).toUpperCase() + eventType.slice(1).replace(/_/g, ' ');
}

export default function TriggersPage() {
  const { t } = useI18n();
  const { data: triggerTypesResult, isLoading: isTriggerTypesLoading } = useTriggerTypes();
  const { data: entityEventsResult, isLoading: isEntityEventsLoading } = useEntityEvents();

  if (isTriggerTypesLoading || isEntityEventsLoading) {
    return <ConnectTriggersSkeleton />;
  }

  const entityEvents = localizeEntityEvents(entityEventsResult?.data ?? [], t.weldconnect.entityEventLabels).map((entry) => ({
    entityType: entry.entityType,
    label: entry.label,
    events: entry.events.map((event) => {
      if (typeof event === 'string') {
        return {
          id: event,
          name: humanizeEventType(event),
          description: '',
        };
      }
      return {
        id: event.id,
        name: event.name || humanizeEventType(event.id),
        description: event.description ?? '',
      };
    }),
  }));

  const triggerTypes = localizeTriggerTypes(
    triggerTypesResult?.data ?? [],
    t.weldconnect.triggers.types,
  );

  return (
    <div className="min-h-screen bg-background">
      <div className="container mx-auto p-8 max-w-[1600px] space-y-8">
        <TriggersClient
          triggerTypes={triggerTypes}
          entityEvents={entityEvents}
        />
      </div>
    </div>
  );
}
