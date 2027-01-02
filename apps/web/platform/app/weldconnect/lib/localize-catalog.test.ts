import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { en } from '@weldsuite/i18n/locales/en';
import { nl } from '@weldsuite/i18n/locales/nl';
import { localizeActionTypes, localizeTriggerTypes } from './localize-catalog';

const catalog = JSON.parse(
  readFileSync(resolve(__dirname, '../../../../../../rust/catalogs/weldconnect.json'), 'utf8'),
) as Record<'actionTypes' | 'triggerTypes', { id: string; name: string; description: string; category: string }[]>;

describe('localizeActionTypes', () => {
  it('names an action in the given language', () => {
    const [action] = localizeActionTypes(
      [{ id: 'send_sms', name: 'Send SMS', description: 'Send an SMS message' }],
      nl.weldconnect.addNodePanel.actions,
    );
    expect(action).toEqual({ id: 'send_sms', name: 'Sms verzenden', description: 'Een sms-bericht versturen' });
  });

  it("keeps the API's text for an action it does not know", () => {
    const action = { id: 'new_step', name: 'New step', description: 'From a newer server' };
    expect(localizeActionTypes([action], nl.weldconnect.addNodePanel.actions)).toEqual([action]);
  });

  it('has a translation for every action the server offers', () => {
    const known = Object.keys(en.weldconnect.addNodePanel.actions);
    expect(catalog.actionTypes.map((a) => a.id).filter((id) => !known.includes(id))).toEqual([]);
  });
});

describe('localizeTriggerTypes', () => {
  it('prefers the trigger over its category', () => {
    const base = { name: 'x', description: 'x' };
    const [gmail, other] = localizeTriggerTypes(
      [
        { ...base, id: 'gmail.new_email', category: 'integration' },
        { ...base, id: 'nightly', category: 'schedule' },
      ],
      nl.weldconnect.triggers.types,
    );
    expect(gmail?.name).toBe('Gmail: nieuwe e-mail');
    expect(other?.name).toBe(nl.weldconnect.triggers.types.schedule.name);
  });

  it('has a translation for every trigger and category the server offers', () => {
    const types = Object.keys(en.weldconnect.triggers.types);
    const categories = Object.keys(en.weldconnect.triggersClient.categories);
    expect(catalog.triggerTypes.map((t) => t.id).filter((id) => !types.includes(id))).toEqual([]);
    expect(catalog.triggerTypes.map((t) => t.category).filter((c) => !categories.includes(c))).toEqual([]);
  });
});
