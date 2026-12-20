import { describe, expect, it } from 'vitest';
import { createWeldMergeApi } from './weldmerge';
import { RESPONSE, recordingApi } from './recording-api.test-helper';
import { MERGE_CHECK_STATUSES, mergePullRequestChecksSchema } from '../schemas/weldmerge-review';

describe('WeldMerge pull request checks', () => {
  it('reads the checks of a pull request', async () => {
    const { api, calls } = recordingApi();
    const merge = createWeldMergeApi(api);
    expect(await merge.pullRequests.checks('mpr_1')).toBe(RESPONSE);
    expect(calls).toEqual([{ method: 'GET', path: '/merge/pull-requests/mpr_1/checks', body: undefined }]);
  });

  it('parses the answer, with a null summary and head when there are no checks', () => {
    const check = {
      id: 'run:1',
      name: 'build',
      status: 'failure',
      source: 'GitHub Actions',
      description: '2 tests failed',
      url: 'https://github.com/acme/app/actions/runs/1',
      startedAt: '2026-12-20T10:00:00Z',
      completedAt: '2026-12-20T10:02:14Z',
    };
    expect(mergePullRequestChecksSchema.parse({ headSha: 'abc', status: 'failure', checks: [check] }).checks).toEqual([check]);
    expect(mergePullRequestChecksSchema.parse({ headSha: null, status: null, checks: [] }).status).toBeNull();
    expect(MERGE_CHECK_STATUSES).toContain('cancelled');
  });

  it('refuses a result it does not know', () => {
    const answer = {
      headSha: 'abc',
      status: 'failure',
      checks: [
        {
          id: 'run:1',
          name: 'build',
          status: 'errored',
          source: null,
          description: null,
          url: null,
          startedAt: null,
          completedAt: null,
        },
      ],
    };
    expect(mergePullRequestChecksSchema.safeParse(answer).success).toBe(false);
  });
});
