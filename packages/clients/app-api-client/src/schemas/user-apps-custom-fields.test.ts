/**
 * The custom fields a WeldApp declares in `weldapp.json`: the same rules the
 * server's `schemas::manifest` applies (`rust/crates/apps-domain`).
 */

import { describe, expect, it } from 'vitest';
import { userAppCustomFieldKey, userAppManifestSchema } from './user-apps';

const manifest = (customFields: unknown[]) => ({ code: 'weldcoach', name: 'WeldCoach', version: '1.0.0', customFields });
const height = { entityType: 'person', slug: 'height_cm', name: 'Height (cm)', fieldType: 'number' };

describe('userAppManifestSchema customFields', () => {
  it('takes the fields an app needs', () => {
    const plan = { entityType: 'person', slug: 'plan', name: 'Plan', fieldType: 'single_select', options: [{ label: 'Monthly', value: 'monthly' }] };
    const parsed = userAppManifestSchema.parse(manifest([height, plan]));
    expect(parsed.customFields?.map(userAppCustomFieldKey)).toEqual(['person.height_cm', 'person.plan']);
  });

  it('refuses what the workspace could not take', () => {
    const refused = (field: Record<string, unknown>) => !userAppManifestSchema.safeParse(manifest([{ ...height, ...field }])).success;
    expect(refused({ entityType: 'invoice' })).toBe(true);
    expect(refused({ fieldType: 'entity_ref' })).toBe(true);
    expect(refused({ slug: 'Height cm' })).toBe(true);
    expect(refused({ fieldType: 'multi_select' })).toBe(true);
    expect(refused({ fieldType: 'single_select', options: [{ label: ' ', value: 'x' }] })).toBe(true);
    expect(refused({ sortOrder: -1 })).toBe(true);
  });

  it('refuses a field declared twice', () => {
    const result = userAppManifestSchema.safeParse(manifest([height, { ...height, name: 'Height again' }]));
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe('each entityType and slug may be declared once');
  });
});
