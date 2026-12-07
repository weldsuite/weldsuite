/**
 * appendDeskMessage writes the conversation's owner back only for an event that
 * changes it. Auto-assignment claims the owner in the background right after a
 * visitor message, so any other append that wrote back the owner it read first
 * would put the old (empty) value over that claim.
 */

import { describe, expect, it } from 'vitest';
import { appendDeskMessage, isDeskSchemaMissing, normalizeEmailSubject, type DeskConversation } from './desk';

/**
 * Just enough of the query builder: one stored conversation, and the columns
 * each update sets. An unlimited select (the SLA engine's policy lookup) finds
 * no rows, so no SLA applies.
 */
function fakeDb(current: Partial<DeskConversation>) {
  const updates: Array<Record<string, unknown>> = [];
  const db = {
    select: () => ({
      from: () => ({ where: () => Object.assign(Promise.resolve([]), { limit: async () => [current] }) }),
    }),
    insert: () => ({
      values: (row: Record<string, unknown>) => {
        const returning = async () => [row];
        // The message insert skips a duplicate id (`onConflictDoNothing`).
        return { returning, onConflictDoNothing: () => ({ returning }) };
      },
    }),
    update: () => ({
      set: (values: Record<string, unknown>) => {
        updates.push(values);
        return { where: () => ({ returning: async () => [{ ...current, ...values }] }) };
      },
    }),
  };
  return { db: db as unknown as Parameters<typeof appendDeskMessage>[0], updates };
}

const generateId = (prefix: string) => `${prefix}_1`;
const stored = { id: 'dconv_1', state: 'open', assigneeId: null, waitingSince: null } as Partial<DeskConversation>;

describe('appendDeskMessage owner write-back', () => {
  it.each([
    ['visitor', 'visitor'],
    ['agent', 'agent'],
    ['bot', 'bot'],
  ] as const)('leaves the owner alone for a %s message', async (_label, authorType) => {
    const { db, updates } = fakeDb(stored);
    await appendDeskMessage(db, { generateId, conversationId: 'dconv_1', kind: 'message', authorType, body: 'hi' });
    expect(updates).toHaveLength(1);
    expect(updates[0]).not.toHaveProperty('assigneeId');
    expect(updates[0]).toHaveProperty('lastMessagePreview', 'hi');
  });

  it.each(['closed', 'reopened', 'rated'] as const)('leaves the owner alone for a %s event', async (eventType) => {
    const { db, updates } = fakeDb({ ...stored, state: 'closed' });
    await appendDeskMessage(db, {
      generateId,
      conversationId: 'dconv_1',
      kind: 'event',
      authorType: 'agent',
      metadata: { eventType },
    });
    expect(updates[0]).not.toHaveProperty('assigneeId');
  });

  it('writes the owner for an assigned event', async () => {
    const { db, updates } = fakeDb(stored);
    const { conversation } = await appendDeskMessage(db, {
      generateId,
      conversationId: 'dconv_1',
      kind: 'event',
      authorType: 'system',
      metadata: { eventType: 'assigned', assigneeId: 'user_ann', auto: true },
      assigneeId: 'user_ann',
    });
    expect(updates[0]).toHaveProperty('assigneeId', 'user_ann');
    expect(conversation.assigneeId).toBe('user_ann');
  });

  it('clears the owner for an unassigned event', async () => {
    const { db, updates } = fakeDb({ ...stored, assigneeId: 'user_ann' });
    await appendDeskMessage(db, {
      generateId,
      conversationId: 'dconv_1',
      kind: 'event',
      authorType: 'agent',
      metadata: { eventType: 'unassigned' },
    });
    expect(updates[0]).toHaveProperty('assigneeId', null);
  });
});

describe('isDeskSchemaMissing', () => {
  it('takes the Postgres codes and messages of a missing table or column', () => {
    expect(isDeskSchemaMissing({ code: '42P01' })).toBe(true);
    expect(isDeskSchemaMissing({ code: '42703' })).toBe(true);
    expect(isDeskSchemaMissing(new Error('column "sla_status" does not exist'))).toBe(true);
    expect(isDeskSchemaMissing(new Error('Relation "desk_messages" Does Not Exist'))).toBe(true);
    expect(isDeskSchemaMissing('failed\nrelation x does not exist\n')).toBe(true);
  });

  it('wants the subject and "does not exist" on one line, something between them', () => {
    expect(isDeskSchemaMissing(new Error('column  does not exist'))).toBe(false);
    expect(isDeskSchemaMissing(new Error('column "x"\n does not exist'))).toBe(false);
    expect(isDeskSchemaMissing(new Error('does not exist: column "x"'))).toBe(false);
    expect(isDeskSchemaMissing(new Error('duplicate key value violates unique constraint'))).toBe(false);
  });

  it('answers a long message without the phrase quickly', () => {
    expect(isDeskSchemaMissing(new Error('column '.repeat(50_000)))).toBe(false);
    expect(isDeskSchemaMissing(new Error('relation '.repeat(50_000)))).toBe(false);
  });
});

describe('normalizeEmailSubject', () => {
  it('strips stacked reply and forward prefixes', () => {
    expect(normalizeEmailSubject('Re: Fwd: RE: Printer is jammed')).toBe('Printer is jammed');
    expect(normalizeEmailSubject('AW: WG: Antw: Doorst: Offerte')).toBe('Offerte');
    expect(normalizeEmailSubject('Fw:Report')).toBe('Report');
  });

  it('leaves a subject without a prefix alone', () => {
    expect(normalizeEmailSubject('  Return policy  ')).toBe('Return policy');
    expect(normalizeEmailSubject('Reorder: 20 boxes')).toBe('Reorder: 20 boxes');
    expect(normalizeEmailSubject(null)).toBe('');
  });
});
