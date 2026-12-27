import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  permissions: new Set<string>(),
  installed: new Set<string>(),
  offered: true,
  objects: [] as unknown[],
}));

vi.mock('@weldsuite/permissions/react', () => ({ useCan: (permission: string) => state.permissions.has(permission) }));
vi.mock('@/hooks/use-is-app-installed', () => ({ useIsAppInstalled: (app: string) => state.installed.has(app) }));
vi.mock('@/hooks/queries/use-custom-objects-queries', () => ({ useCustomObjects: () => ({ data: state.objects }) }));
vi.mock('@/lib/edition', () => ({ isAppOffered: () => state.offered, isFeatureAvailable: () => true }));

import { useLiveBlockTypes } from './use-live-block-types';

const types = () => renderHook(() => useLiveBlockTypes()).result.current;

beforeEach(() => {
  state.permissions = new Set(['companies:read', 'panel_reports:read', 'sheets:read']);
  state.installed = new Set(['weldcrm', 'weldpanel', 'weldsheets']);
  state.offered = true;
  state.objects = [];
});

describe('useLiveBlockTypes', () => {
  it('offers every block to a person who can read all the sources', () => {
    expect(types()).toEqual(['crmList', 'panelChart', 'liveTable']);
  });

  it('leaves out a block whose data the person may not read', () => {
    state.permissions.delete('companies:read');
    expect(types()).toEqual(['panelChart', 'liveTable']);
  });

  it('leaves out a block whose app the workspace does not have', () => {
    state.installed.delete('weldpanel');
    expect(types()).toEqual(['crmList', 'liveTable']);
  });

  it('offers a live table for custom objects without WeldSheets', () => {
    state.installed.clear();
    expect(types()).toEqual([]);
    state.objects = [{ id: 'obj_1' }];
    expect(types()).toEqual(['liveTable']);
  });

  it('offers no app that this edition leaves out', () => {
    state.offered = false;
    expect(types()).toEqual([]);
  });
});
