import { describe, expect, it } from 'vitest';
import { pageOf } from './use-page-entrance';

describe('pageOf', () => {
  it('tells two sections of an app apart', () => {
    expect(pageOf('/weldcrm/people')).not.toBe(pageOf('/weldcrm/companies'));
  });

  it('tells two records apart', () => {
    expect(pageOf('/weldflow/project/a/tasks')).not.toBe(pageOf('/weldflow/project/b/tasks'));
  });

  it('counts the tabs of one record as one page', () => {
    expect(pageOf('/weldflow/project/a/tasks')).toBe(pageOf('/weldflow/project/a/pipeline'));
  });

  it('reads a preview path as the page it previews', () => {
    expect(pageOf('/preview/weldflow/project/a/tasks')).toBe(pageOf('/weldflow/project/a/tasks'));
  });
});
