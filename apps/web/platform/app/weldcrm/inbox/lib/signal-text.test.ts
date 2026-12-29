import { describe, expect, it } from 'vitest';
import { en } from '@weldsuite/i18n/locales/en';
import { nl } from '@weldsuite/i18n/locales/nl';
import type { CrmSignal } from '@weldsuite/app-api-client/schemas/crm-signals';
import { makeSignal } from './signal.fixture';
import { signalContact, signalDraft, signalSentence, signalSourcePath, signalTaskTitle } from './signal-text';
import { snoozeUntil } from './snooze';

const copy = en.crmInbox;

describe('what a signal says', () => {
  it('reads the invoice behind it', () => {
    const sentence = signalSentence(makeSignal(), copy, 'en');
    expect(sentence).toMatch(/^Invoice 2026-041 for .*1,210\.00 was due on .*2026.*\.$/);
    expect(signalSentence(makeSignal(), nl.crmInbox, 'nl')).toContain('Factuur 2026-041');
    expect(signalTaskTitle(makeSignal(), copy, 'en')).toBe('Follow up on invoice 2026-041: Jo Smit');
  });

  it('says who declined, and who let it expire', () => {
    const signed = (outcome: 'declined' | 'expired') =>
      makeSignal({
        kind: 'sign_stalled',
        facts: { outcome },
        source: { type: 'sign_envelope', id: 'env_1', details: { title: 'Contract' } },
      });
    expect(signalSentence(signed('declined'), copy, 'en')).toBe('Jo Smit declined to sign “Contract”.');
    expect(signalSentence(signed('expired'), copy, 'en')).toBe('“Contract” expired before Jo Smit signed it.');
  });

  it('greets by first name, and a company without one', () => {
    expect(signalDraft(makeSignal(), copy, 'en').text).toMatch(/^Hi Jo,\n\nInvoice 2026-041/);
    expect(signalDraft(makeSignal({ person: null }), copy, 'en').text).toMatch(/^Hello,\n\n/);
  });

  it('keeps markup in a name or a title out of the email', () => {
    const signal = makeSignal({
      kind: 'sign_stalled',
      source: { type: 'sign_envelope', id: 'env_1', details: { title: '<img src=x onerror=alert(1)>' } },
    });
    expect(signalDraft(signal, copy, 'en').html).not.toContain('<img');
  });

  it('falls back to the company for a missing address', () => {
    const signal = makeSignal();
    expect(signalContact({ ...signal, person: { ...signal.person!, email: null } }, 'email')).toBe('info@acme.test');
  });

  it('links to the record behind it', () => {
    expect(signalSourcePath(makeSignal())).toBe('/weldbooks/invoices/inv_1');
    const reply = makeSignal({ source: { type: 'reach_message', id: 'msg_1', details: { threadKey: 'a/b' } } });
    expect(signalSourcePath(reply)).toBe('/weldreach/inbox?thread=a%2Fb');
  });

  it('says how much usage changed, and never says so in the email', () => {
    const usage = (kind: 'usage_up' | 'usage_down', person: CrmSignal['person'] = null) =>
      makeSignal({ kind, person, facts: { change: 60 }, source: { type: 'panel_project', id: 'pnp_1', details: { title: 'Shop' } } });
    expect(signalSentence(usage('usage_up'), copy, 'en')).toBe('Acme used Shop 60% more than usual in the last seven days.');
    expect(signalSentence(usage('usage_down'), copy, 'en')).toContain('60% less');
    for (const kind of ['usage_up', 'usage_down'] as const) {
      expect(signalDraft(usage(kind), copy, 'en').text).not.toMatch(/60|Shop|usage/i);
    }
    expect(signalSourcePath(usage('usage_up'))).toContain('/weldcrm/companies?');
    expect(signalSourcePath(usage('usage_up', makeSignal().person))).toContain('/weldcrm/people?');
  });

  it('comes back at nine in the morning', () => {
    const now = new Date(2026, 11, 30, 17, 20);
    expect(snoozeUntil('snoozeTomorrow', now)).toEqual(new Date(2026, 11, 31, 9));
    expect(snoozeUntil('snoozeWeek', now)).toEqual(new Date(2027, 0, 6, 9));
  });
});
