import { describe, expect, it } from 'vitest';
import { applyFilters, type OfficeFile } from './office-file-list';

const at = (day: string) => new Date(`${day}T15:30:00`).getTime();
const file = (id: string, updated: string, role?: OfficeFile['role']): OfficeFile => ({ id, name: id, createdAt: at('2026-12-01'), updatedAt: at(updated), canEdit: true, role });
const files = [file('mine', '2026-12-10', 'owner'), file('theirs', '2026-12-20', 'viewer'), file('shared', '2026-12-21', 'editor')];
const ids = (field: string, operator: string, value: string) => applyFilters(files, [{ id: 'f', field, operator, value }]).map((f) => f.id);

describe('the filters of the file list', () => {
  it('splits your own files from other people’s', () => {
    expect(ids('owner', 'is', 'me')).toEqual(['mine']);
    expect(ids('owner', 'is', 'others')).toEqual(['theirs', 'shared']);
  });

  it('goes by whole days', () => {
    expect(ids('updated', 'is', '2026-12-20')).toEqual(['theirs']);
    expect(ids('updated', 'before', '2026-12-20')).toEqual(['mine']);
    expect(ids('updated', 'after', '2026-12-20')).toEqual(['shared']);
    expect(ids('created', 'is', '2026-12-01')).toHaveLength(3);
  });

  it('lets everything through until a filter has a value', () => {
    expect(ids('updated', 'is', '')).toHaveLength(3);
  });
});
