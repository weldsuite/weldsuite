import assert from 'node:assert/strict';
import { test } from 'node:test';
import { customFieldKey, isBundleIconPath, manifestSchema } from './manifest.js';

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

test('an icon is a Lucide name, an image in the bundle or a logo URL', () => {
  const withIcon = (icon: string) => ({ code: 'weldcoach', name: 'WeldCoach', version: '1.0.0', icon });
  for (const icon of [
    'Dumbbell',
    'icon.svg',
    `assets/` + 'a'.repeat(60) + '/icon.png',
    'https://cdn.example.com/logo.png',
  ]) {
    assert.equal(manifestSchema.safeParse(withIcon(icon)).success, true, icon);
  }
  for (const icon of [' ', 'a'.repeat(60)]) {
    assert.equal(manifestSchema.safeParse(withIcon(icon)).success, false, icon);
  }
  assert.equal(isBundleIconPath('icon.svg'), true);
  for (const icon of ['Dumbbell', '../icon.svg', './icon.svg', '.icon.svg', 'icon.gif']) {
    assert.equal(isBundleIconPath(icon), false, icon);
  }
});
