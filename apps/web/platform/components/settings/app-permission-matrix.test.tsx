import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import { nl } from '@weldsuite/i18n/locales/nl';
import { extraPermissionLabel, usePermissionSections } from './app-permission-matrix';

const locale = vi.hoisted(() => ({ strings: {} as unknown }));
vi.mock('@weldsuite/i18n/client', () => ({
  useTranslations: () => (path: string) =>
    path.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], locale.strings) ?? path,
}));

function objectsIn(strings: unknown) {
  locale.strings = strings;
  const { result } = renderHook(() => usePermissionSections());
  return result.current.flatMap((section) => section.objects);
}

describe('permission names', () => {
  it('has a translation for every object in the catalog', () => {
    const translated = en.settings.roles.objects as Record<string, string>;
    const missing = objectsIn(en).filter(({ object }) => !translated[object]);
    expect(missing.map(({ object }) => object)).toEqual([]);
  });

  it('names objects in the language of the user', () => {
    const companies = objectsIn(nl).find(({ object }) => object === 'companies');
    expect(companies?.objectName).toBe(nl.settings.roles.objects.companies);
    expect(companies?.objectName).not.toBe(en.settings.roles.objects.companies);
  });

  it('gives every extra permission of an object a label of its own', () => {
    const t = (path: string) =>
      (path.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], en) as string) ?? path;
    const doubles = objectsIn(en).filter((object) => {
      const labels = object.extras.map((perm) => extraPermissionLabel(perm, object, t));
      return new Set(labels).size !== labels.length;
    });
    expect(doubles.map(({ object }) => object)).toEqual([]);
  });
});
