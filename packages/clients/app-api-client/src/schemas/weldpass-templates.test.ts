import { describe, expect, it } from 'vitest';
import type { WeldPassTemplate } from '../domains/weldpass-passwords';
import {
  CUSTOM_FIELD_ID_PATTERN,
  MAX_CUSTOM_FIELDS,
  TEMPLATE_ICON_PATTERN,
  TEMPLATE_ID_PATTERN,
  createTemplateSchema,
  itemInputSchema,
  weldpassCustomFieldKindSchema,
  weldpassItemTypeSchema,
} from './weldpass-passwords';
import {
  WELDPASS_BUILTIN_TEMPLATES,
  WELDPASS_TEMPLATE_ICONS,
  builtinTemplate,
  newCustomFieldId,
  switchTemplateFields,
  templateChoices,
  templateIconOf,
  type CustomFieldFormValue,
  type TemplateChoice,
} from './weldpass-templates';

const text = {
  name: (id: string) => `name:${id}`,
  label: (id: string, field: string) => `${id}.${field}`,
};

function workspaceTemplate(overrides: Partial<WeldPassTemplate>): WeldPassTemplate {
  return {
    id: 'wpl_1',
    name: 'Router',
    icon: 'router',
    type: 'login',
    fields: [{ id: 'model', label: 'Model', kind: 'text' }],
    createdBy: null,
    updatedBy: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('the built-in catalog', () => {
  it('holds valid, distinct templates with known kinds and icons', () => {
    const ids = new Set<string>();
    for (const template of WELDPASS_BUILTIN_TEMPLATES) {
      expect(template.id).toMatch(TEMPLATE_ID_PATTERN);
      expect(template.id.startsWith('wpl_')).toBe(false);
      expect(ids.has(template.id)).toBe(false);
      ids.add(template.id);
      expect(weldpassItemTypeSchema.safeParse(template.type).success).toBe(true);
      expect(WELDPASS_TEMPLATE_ICONS).toContain(template.icon);
      expect(template.fields.length).toBeGreaterThan(0);
      expect(template.fields.length).toBeLessThanOrEqual(MAX_CUSTOM_FIELDS);
      const fieldIds = new Set(template.fields.map((field) => field.id));
      expect(fieldIds.size).toBe(template.fields.length);
      for (const field of template.fields) {
        expect(field.id).toMatch(CUSTOM_FIELD_ID_PATTERN);
        expect(weldpassCustomFieldKindSchema.safeParse(field.kind).success).toBe(true);
      }
    }
    for (const icon of WELDPASS_TEMPLATE_ICONS) expect(icon).toMatch(TEMPLATE_ICON_PATTERN);
  });

  it('makes items the API accepts', () => {
    for (const choice of templateChoices(text, [])) {
      const fields = { login: { username: '' }, note: { content: '' }, card: {} }[choice.type];
      const parsed = itemInputSchema.safeParse({
        type: choice.type,
        title: 'T',
        fields,
        templateId: choice.id,
        customFields: choice.fields.map((field) => ({ ...field, value: '' })),
      });
      expect(parsed.success).toBe(true);
    }
  });

  it('finds a built-in template by id', () => {
    expect(builtinTemplate('server')?.type).toBe('login');
    expect(builtinTemplate('wpl_x')).toBeUndefined();
    expect(builtinTemplate(null)).toBeUndefined();
  });
});

describe('templateChoices', () => {
  it('lists the built-in ones first, named by the client, then the workspace ones by name', () => {
    const choices = templateChoices(text, [
      workspaceTemplate({ id: 'wpl_b', name: 'zebra' }),
      workspaceTemplate({ id: 'wpl_a', name: 'Alpha', fields: [{ id: 'x', label: 'X', kind: 'later' }] }),
    ]);
    const builtIn = choices.filter((choice) => choice.builtIn);
    expect(builtIn).toHaveLength(WELDPASS_BUILTIN_TEMPLATES.length);
    expect(builtIn[0]?.name).toBe(`name:${WELDPASS_BUILTIN_TEMPLATES[0]?.id}`);
    expect(choices.slice(-2).map((choice) => choice.id)).toEqual(['wpl_a', 'wpl_b']);
    // A kind this build doesn't know is offered as text.
    expect(choices.at(-2)?.fields[0]?.kind).toBe('text');
  });
});

describe('templateIconOf', () => {
  it("uses the template's icon, or none for a deleted or missing template", () => {
    const own = [workspaceTemplate({ id: 'wpl_1', icon: 'router' })];
    expect(templateIconOf('server', own)).toBe('server');
    expect(templateIconOf('wpl_1', own)).toBe('router');
    expect(templateIconOf('wpl_gone', own)).toBeNull();
    expect(templateIconOf(null, own)).toBeNull();
  });
});

describe('switchTemplateFields', () => {
  const server = templateChoices(text, []).find((choice) => choice.id === 'server') as TemplateChoice;
  const wifi = templateChoices(text, []).find((choice) => choice.id === 'wifi') as TemplateChoice;

  it('starts an item with the template fields, empty', () => {
    const fields = switchTemplateFields([], server);
    expect(fields.map((field) => field.id)).toEqual(['hostname', 'port', 'admin_url']);
    expect(fields.every((field) => field.value === '')).toBe(true);
  });

  it('keeps fields with a value and replaces the empty ones', () => {
    const current: CustomFieldFormValue[] = switchTemplateFields([], server).map((field) =>
      field.id === 'hostname' ? { ...field, value: 'db.local' } : field,
    );
    const next = switchTemplateFields(current, wifi);
    expect(next.map((field) => field.id)).toEqual([
      'hostname',
      'network_name',
      'password',
      'security',
    ]);
    expect(switchTemplateFields(current, null).map((field) => field.id)).toEqual(['hostname']);
  });
});

describe('newCustomFieldId', () => {
  it('makes an id that fits the pattern and is not taken', () => {
    const id = newCustomFieldId([{ id: 'abc' }]);
    expect(id).toMatch(CUSTOM_FIELD_ID_PATTERN);
    expect(id).not.toBe('abc');
  });
});

describe('createTemplateSchema', () => {
  it('takes a name, an icon, a base type and fields without values', () => {
    expect(
      createTemplateSchema.safeParse({
        name: ' Router ',
        icon: 'router',
        type: 'login',
        fields: [{ id: 'model', label: 'Model', kind: 'text' }],
      }),
    ).toMatchObject({ success: true, data: { name: 'Router' } });
    expect(
      createTemplateSchema.safeParse({
        name: 'Two',
        type: 'note',
        fields: [
          { id: 'a', label: 'A', kind: 'text' },
          { id: 'a', label: 'B', kind: 'text' },
        ],
      }).success,
    ).toBe(false);
    expect(
      createTemplateSchema.safeParse({ name: 'Bad icon', icon: 'Not An Icon', type: 'note', fields: [] })
        .success,
    ).toBe(false);
  });
});
