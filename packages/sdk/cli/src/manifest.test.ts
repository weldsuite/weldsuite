import assert from 'node:assert/strict';
import { test } from 'node:test';
import { customFieldKey, manifestSchema } from './manifest.js';

const manifest = (customFields: unknown[]) => ({ code: 'weldcoach', name: 'WeldCoach', version: '1.0.0', customFields });
const height = { entityType: 'person', slug: 'height_cm', name: 'Height (cm)', fieldType: 'number' };

test('a manifest keeps the custom fields it declares, so deploy sends them', () => {
  const parsed = manifestSchema.parse(manifest([height]));
  assert.deepEqual(parsed.customFields?.map(customFieldKey), ['person.height_cm']);
});

test('a custom field the workspace could not take fails before upload', () => {
  for (const field of [
    { ...height, entityType: 'invoice' },
    { ...height, fieldType: 'single_select' },
    { ...height, slug: 'Height cm' },
  ]) {
    assert.equal(manifestSchema.safeParse(manifest([field])).success, false, JSON.stringify(field));
  }
  assert.equal(manifestSchema.safeParse(manifest([height, height])).success, false);
});
