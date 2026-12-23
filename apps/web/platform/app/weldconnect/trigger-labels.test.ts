import { describe, expect, it } from 'vitest';
import { en } from '@weldsuite/i18n/locales/en';
import { getTriggerLabel } from './trigger-labels';

const labels = en.weldconnect.triggerEmptyState;

describe('getTriggerLabel', () => {
  it.each([
    ['entity_event', labels.entityEvent],
    ['schedule', labels.schedule],
    ['webhook', labels.webhook],
    ['workflow_complete', labels.workflowComplete],
    ['feed', labels.feed],
    ['manual', labels.manual],
    [null, labels.manual],
  ])('names %s', (type, label) => {
    expect(getTriggerLabel(en, type)).toBe(label);
  });

  it('makes a readable label of a type it does not know', () => {
    expect(getTriggerLabel(en, 'some_new-type')).toBe('Some new type');
  });
});
