import { describe, expect, it } from 'vitest';
import { getTranslations } from '@weldsuite/i18n';
import { humanizeAuditAction, projectAuditActionKey } from './audit-actions';

describe('projectAuditActionKey', () => {
  it('maps a known action code to its audit translation key', () => {
    expect(projectAuditActionKey('secret.created')).toBe('weldpass.audit.actions.secret.created');
  });

  it('returns null for a code it does not know', () => {
    expect(projectAuditActionKey('something.else')).toBeNull();
  });

  it('has an English sentence for every key it hands out', () => {
    const actions = getTranslations('weldpass').audit.actions as unknown as Record<string, Record<string, string>>;
    for (const code of [
      'project.deleted',
      'secret.created',
      'secrets.imported',
      'sync_target.updated',
      'sync.failed',
    ]) {
      const [group, verb] = code.split('.') as [string, string];
      expect(typeof actions[group]?.[verb]).toBe('string');
    }
  });
});

describe('humanizeAuditAction', () => {
  it('drops the dots and underscores of a raw code', () => {
    expect(humanizeAuditAction('sync_target.created')).toBe('sync target created');
  });
});
