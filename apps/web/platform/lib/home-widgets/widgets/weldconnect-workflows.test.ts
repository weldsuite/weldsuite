import { describe, expect, it } from 'vitest';
import { en } from '@weldsuite/i18n/locales/en';
import type { Workflow } from '@/lib/api/domains/weldconnect';
import { mapTrigger, mapWorkflow } from './weldconnect-workflows';

function workflow(triggers: unknown): Workflow {
  return { id: 'wf_1', name: 'Welcome mail', status: 'active', triggers, steps: [] } as unknown as Workflow;
}

describe('weldconnect-workflows widget: trigger', () => {
  it('says "No trigger" for a workflow without a trigger, not Webhook', () => {
    expect(mapTrigger([], en).triggerLabel).toBe(en.weldconnect.workflowsClient.noTrigger);
    expect(mapTrigger(undefined, en).triggerLabel).toBe(en.weldconnect.workflowsClient.noTrigger);
  });

  it('keeps the entity-event name instead of calling it a webhook', () => {
    expect(mapTrigger([{ type: 'entity_event' }] as Workflow['triggers'], en).triggerLabel).toBe(
      en.weldconnect.triggerEmptyState.entityEvent,
    );
  });

  it('labels schedules and manual triggers with their own names and icons', () => {
    expect(mapTrigger([{ type: 'schedule' }] as Workflow['triggers'], en)).toEqual({
      trigger: 'schedule',
      triggerLabel: en.weldconnect.triggerEmptyState.schedule,
    });
    expect(mapTrigger([{ type: 'manual' }] as Workflow['triggers'], en).trigger).toBe('manual');
  });

  it('puts the label on the row', () => {
    expect(mapWorkflow(workflow([]), en).triggerLabel).toBe(en.weldconnect.workflowsClient.noTrigger);
  });
});
