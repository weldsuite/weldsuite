import { describe, expect, it } from 'vitest';
import {
  findBuiltInTemplate,
  resolveBuiltInTemplate,
  type BuiltInTemplateCatalog,
  type BuiltInTemplateStrings,
} from './weldconnect-templates';

const strings: BuiltInTemplateStrings = {
  name: 'Required changes from suppliers',
  description: 'Follows a feed.',
  steps: {
    changed: 'Update?',
    update: 'Post the update',
    classify: 'Classify',
    check: 'Action required?',
    summary: 'Sum up',
    task: 'Create a task',
    announce: 'Announce',
    inform: 'Inform',
  },
  text: {
    action: 'Action required',
    outage: 'Outage',
    information: 'Information only',
    classifyText: '"{action}" when unsure. {title} {text}',
    summaryPrompt: 'Sum up {title}',
    taskTitle: '{feed}: {title}',
    taskDescription: '{summary} {link}',
    actionMessage: '{summary} {task}',
    informMessage: '{category}: {title}',
    updateMessage: 'Update: {title}',
  },
};

describe('the template "Required changes from suppliers"', () => {
  const definition = findBuiltInTemplate('builtin_supplier_changes');
  if (!definition) throw new Error('builtin_supplier_changes is missing');
  // Only this template is resolved, so the catalog holds only its strings.
  const template = resolveBuiltInTemplate(definition, { supplierChanges: strings } as BuiltInTemplateCatalog);
  const step = (id: string) => {
    const found = template.steps.find((candidate) => candidate.id === id);
    if (!found) throw new Error(`no step ${id}`);
    return found;
  };

  it('starts from a feed, for new and changed items, with the address left to fill in', () => {
    expect(template.triggers).toMatchObject([{ type: 'feed', feedUrl: '', feedItems: 'new_and_updated' }]);
    expect(template.setup).toContainEqual({ triggerId: template.triggers[0].id, field: 'feedUrl' });
  });

  it('only passes a changed item on: every other step is for new items', () => {
    expect(step('step_changed').config).toMatchObject({ field: '{{trigger.change}}', operator: 'eq', value: 'updated' });
    const onUpdate = template.steps.filter((s) => s.parentBranchId === 'step_changed_if').map((s) => s.type);
    expect(onUpdate).toEqual(['post_chat_message']);
    expect(step('step_classify').parentBranchId).toBe('step_changed_if_not');
  });

  it('makes a task when AI picks the category the condition looks for', () => {
    const { categories } = step('step_classify').config as { categories: string[] };
    expect(categories).toContain(step('step_check').config.value);
    expect(step('step_check').config.field).toBe('{{steps.step_classify.category}}');
    expect(step('step_task')).toMatchObject({
      type: 'create_task',
      parentBranchId: 'step_check_if',
      config: {
        title: '{{trigger.feedTitle}}: {{trigger.title}}',
        description: '{{steps.step_summary.text}} {{trigger.link}}',
        priority: 'high',
      },
    });
    expect(step('step_inform').parentBranchId).toBe('step_check_if_not');
  });
});
