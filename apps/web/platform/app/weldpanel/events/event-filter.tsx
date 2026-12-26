/** Which events the explorer lists: a picker that adds one, and a chip per event picked. */

import { X } from 'lucide-react';
import { useI18n } from '@/lib/i18n/provider';
import { eventLabel, usePanelDefinitions } from '../components/definitions';
import { EventPicker } from '../components/pickers';

/** Most events a spec takes (`eventsSpecSchema`). */
const MAX_EVENTS = 20;

interface EventFilterProps {
  projectId: string;
  /** Names or custom event refs; empty is every event. */
  events: readonly string[];
  onChange: (events: string[]) => void;
}

export function EventFilter({ projectId, events, onChange }: Readonly<EventFilterProps>) {
  const { t } = useI18n();
  const te = t.weldpanel.observe.events;
  const definitions = usePanelDefinitions();
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <EventPicker
        projectId={projectId}
        value=""
        onChange={(event) => {
          if (!events.includes(event)) onChange([...events, event]);
        }}
        placeholder={events.length === 0 ? te.allEvents : te.addEvent}
        ariaLabel={te.addEvent}
        disabled={events.length >= MAX_EVENTS}
        className="h-8 w-auto max-w-56 shadow-none"
      />
      {events.length > 0 && (
        <ul className="contents" aria-label={te.title}>
          {events.map((event) => {
            const label = eventLabel(definitions, event);
            return (
              <li key={event} className="flex min-w-0 items-center gap-1 rounded-full border bg-muted/50 py-0.5 pl-3 pr-1 text-sm">
                <span className="max-w-48 truncate">{label}</span>
                <button
                  type="button"
                  className="rounded-full p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                  aria-label={te.removeEvent.replace('{event}', label)}
                  onClick={() => onChange(events.filter((other) => other !== event))}
                >
                  <X className="size-3" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
