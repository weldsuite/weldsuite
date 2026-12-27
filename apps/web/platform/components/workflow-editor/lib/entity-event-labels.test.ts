import { describe, expect, it } from 'vitest';
import { nl } from '@weldsuite/i18n/locales/nl';
import type { EntityEvent } from '@/hooks/queries/use-automation-queries';
import { localizeEntityEvents } from './entity-event-labels';

describe('localizeEntityEvents', () => {
  it('names what it knows in the user’s language and keeps the rest', () => {
    const catalog: EntityEvent[] = [
      { entityType: 'ticket', label: 'Ticket', category: 'Support', events: [{ id: 'created', name: 'Ticket: Created' }, { id: 'brand_new', name: 'Ticket: Brand new' }] },
      { entityType: 'gadget', label: 'Gadget', category: 'Things', events: [] },
    ];
    const labels = nl.weldconnect.entityEventLabels;
    const [ticket, gadget] = localizeEntityEvents(catalog, labels);

    const created = labels.event.replace('{entity}', labels.entities.ticket).replace('{event}', labels.events.created);
    expect(ticket).toMatchObject({
      label: labels.entities.ticket,
      events: [{ id: 'created', name: created }, { id: 'brand_new', name: 'Ticket: Brand new' }],
    });
    expect(gadget).toMatchObject({ label: 'Gadget', category: 'Things' });
  });
});
