import { describe, expect, it } from 'vitest';
import { invalidationFilter, keyMentionsAny } from './use-realtime-sync';

describe('keyMentionsAny', () => {
  it('matches an id as a key part or a filter value only', () => {
    expect(keyMentionsAny(['weldpanel', 'project', 'prj_1'], ['prj_1'])).toBe(true);
    expect(keyMentionsAny(['weldpanel', 'list', { projectId: 'prj_1' }], ['prj_1'])).toBe(true);
    expect(keyMentionsAny(['weldpanel', 'project', 'prj_10'], ['prj_1'])).toBe(false);
    expect(keyMentionsAny(['weldpanel', 'project', 'prj_1'], [])).toBe(false);
  });
});

describe('invalidationFilter', () => {
  it('invalidates the whole prefix when nothing was deleted', () => {
    expect(invalidationFilter(['weldpanel'], [])).toEqual({ queryKey: ['weldpanel'] });
  });

  it('skips the queries of records deleted in the batch', () => {
    const filter = invalidationFilter(['weldpanel'], ['prj_1']);
    expect(filter.queryKey).toEqual(['weldpanel']);
    expect(filter.predicate?.({ queryKey: ['weldpanel', 'project', 'prj_1'] })).toBe(false);
    expect(filter.predicate?.({ queryKey: ['weldpanel', 'projects', 'list'] })).toBe(true);
  });
});
