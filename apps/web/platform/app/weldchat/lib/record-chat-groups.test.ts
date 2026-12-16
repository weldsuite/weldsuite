import { describe, expect, it, vi } from 'vitest';
import { isUnreadRecordChat, uniqueRows } from './record-chat-groups';
import {
  BOOKS_RECORD_CHAT_TYPES,
  getRecordChatTypeInfo,
  offeredRecordChatTypes,
  openRecordPanel,
} from './record-chat-types';

/** Whether the edition has questions to the accountant (`books-questions`); Global has not. */
const edition = vi.hoisted(() => ({ questions: true }));
vi.mock('@/lib/edition', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/edition')>();
  return {
    ...actual,
    isFeatureAvailable: (feature: Parameters<typeof actual.isFeatureAvailable>[0]) =>
      feature === 'books-questions' ? edition.questions : actual.isFeatureAvailable(feature),
  };
});

describe('unread state', () => {
  const at = (minute: number) => new Date(Date.UTC(2026, 9, 25, 9, minute)).toISOString();

  it('counts a chat as unread like the server: not muted, a message after the read marker', () => {
    expect(isUnreadRecordChat({ id: 'a', lastMessageAt: at(5), lastReadAt: at(1) })).toBe(true);
    expect(isUnreadRecordChat({ id: 'b', lastMessageAt: at(5), lastReadAt: null })).toBe(true);
    expect(isUnreadRecordChat({ id: 'c', lastMessageAt: at(5), lastReadAt: at(5) })).toBe(false);
    expect(isUnreadRecordChat({ id: 'd', lastMessageAt: at(5), lastReadAt: at(1), isMuted: true })).toBe(false);
    expect(isUnreadRecordChat({ id: 'e', lastMessageAt: null })).toBe(false);
  });
});

describe('uniqueRows', () => {
  it('keeps each chat once across pages', () => {
    const rows = uniqueRows([{ data: [{ id: 'a' }, { id: 'b' }] }, { data: [{ id: 'b' }, { id: 'c' }] }, undefined]);
    expect(rows.map((r) => r.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('record chat types', () => {
  it('describes every canonical type and none of the legacy names', () => {
    for (const type of ['company', 'person', 'task', 'project', 'domain']) {
      expect(getRecordChatTypeInfo(type)?.panelType).toBe(type);
    }
    expect(getRecordChatTypeInfo('contact')).toBeNull();
    expect(getRecordChatTypeInfo('customer')).toBeNull();
    expect(getRecordChatTypeInfo(undefined)).toBeNull();
  });
});

describe('WeldBooks record chat types (books-questions)', () => {
  const isBooksType = (type: string) => (BOOKS_RECORD_CHAT_TYPES as readonly string[]).includes(type);

  it('lists the six types after the base ones, in a fixed order', () => {
    edition.questions = true;
    expect(offeredRecordChatTypes().slice(-BOOKS_RECORD_CHAT_TYPES.length)).toEqual([...BOOKS_RECORD_CHAT_TYPES]);
  });

  it('shows the icon, the labels and where the record opens for every type', () => {
    edition.questions = true;
    for (const type of BOOKS_RECORD_CHAT_TYPES) {
      const info = getRecordChatTypeInfo(type);
      expect(info).not.toBeNull();
      expect(info?.icon).toBeTruthy();
      expect(info?.groupLabelKey).toBe(`sweep.weldchat.recordChats.groups.${type}`);
      expect(info?.labelKey).toBe(`sweep.weldchat.recordChats.types.${type}`);
      expect(info?.openLabelKey).toBe(`sweep.weldchat.recordChats.open.${type}`);
    }
    expect(getRecordChatTypeInfo('invoice')?.panelType).toBe('invoice');
    expect(getRecordChatTypeInfo('bill')?.panelType).toBe('bill');
    expect(getRecordChatTypeInfo('bank_transaction')?.panelType).toBe('bank_transaction');
    expect(getRecordChatTypeInfo('vat_return')?.panelType).toBe('vat_return');
    expect(getRecordChatTypeInfo('accounting_contact')?.panelType).toBe('weldbooks_contact');
  });

  it('opens a panel for a record, and the documents page for an inbox document', () => {
    edition.questions = true;
    const open = vi.fn();
    const push = vi.fn();
    openRecordPanel(open, 'accounting_contact', 'prt_1', push);
    expect(open).toHaveBeenCalledWith({ type: 'weldbooks_contact', id: 'prt_1' });
    openRecordPanel(open, 'accounting_document', 'doc 1', push);
    expect(push).toHaveBeenCalledWith('/weldbooks/documents?document=doc%201');
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('leaves them out where the edition has no questions (Global)', () => {
    edition.questions = false;
    expect(offeredRecordChatTypes().filter(isBooksType)).toEqual([]);
    for (const type of BOOKS_RECORD_CHAT_TYPES) expect(getRecordChatTypeInfo(type)).toBeNull();
    edition.questions = true;
  });
});
