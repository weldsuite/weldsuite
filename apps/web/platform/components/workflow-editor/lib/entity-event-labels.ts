import type { EntityEvent } from '@/hooks/queries/use-automation-queries';

/** `t.weldconnect.entityEventLabels` */
export interface EntityEventLabels {
  /** `{entity}: {event}` */
  event: string;
  categories: Readonly<Record<string, string>>;
  entities: Readonly<Record<string, string>>;
  events: Readonly<Record<string, string>>;
}

/**
 * The entity-event catalog in the user's language: the server names its record
 * types and events in English only. What has no translation keeps that name.
 */
export function localizeEntityEvents(catalog: readonly EntityEvent[], labels: EntityEventLabels): EntityEvent[] {
  return catalog.map((entry) => {
    const entity = labels.entities[entry.entityType] ?? entry.label ?? entry.entityType;
    return {
      ...entry,
      category: entry.category && (labels.categories[entry.category] ?? entry.category),
      label: entity,
      events: entry.events.map((event) => {
        const id = typeof event === 'string' ? event : event.id;
        const translated = labels.events[id];
        if (!translated) return event;
        return { ...(typeof event === 'string' ? {} : event), id, name: labels.event.replace('{entity}', entity).replace('{event}', translated) };
      }),
    };
  });
}
