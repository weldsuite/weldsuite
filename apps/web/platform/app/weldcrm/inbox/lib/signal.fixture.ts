import type { CrmSignal } from '@weldsuite/app-api-client/schemas/crm-signals';

/** An overdue invoice of Jo Smit at Acme, for the Inbox's tests. */
export function makeSignal(changes: Partial<CrmSignal> = {}): CrmSignal {
  return {
    id: 'csig_1',
    kind: 'invoice_overdue',
    status: 'open',
    facts: {},
    suggestedAction: 'email',
    action: null,
    handledBy: null,
    handledAt: null,
    snoozedUntil: null,
    raisedAt: '2026-12-27T09:00:00.000Z',
    company: { id: 'com_1', name: 'Acme', avatarUrl: null, email: 'info@acme.test', phone: null, doNotCall: false },
    person: {
      id: 'per_1',
      name: 'Jo Smit',
      firstName: 'Jo',
      avatarUrl: null,
      email: 'jo@acme.test',
      phone: '+31201234567',
      doNotCall: false,
    },
    source: {
      type: 'invoice',
      id: 'inv_1',
      details: { number: '2026-041', balanceDue: '1210.00', currency: 'EUR', dueDate: '2026-12-17T00:00:00.000Z' },
    },
    canAct: true,
    ...changes,
  };
}
