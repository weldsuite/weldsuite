import { describe, expect, it } from 'vitest';
import { createWeldMergeApi } from './weldmerge';
import { RESPONSE, recordingApi } from './recording-api.test-helper';

describe('WeldMerge security client', () => {
  it('reads the overview, for all repositories or one', async () => {
    const { api, calls } = recordingApi();
    const merge = createWeldMergeApi(api);
    expect(await merge.security.overview()).toBe(RESPONSE);
    await merge.security.overview({ repositoryId: 'mrp_1' });
    expect(calls).toEqual([
      { method: 'GET', path: '/merge/security/overview', body: undefined },
      { method: 'GET', path: '/merge/security/overview?repositoryId=mrp_1', body: undefined },
    ]);
  });

  it('lists findings with lists joined and only a true known-exploited filter sent', async () => {
    const { api, calls } = recordingApi();
    const merge = createWeldMergeApi(api);
    await merge.security.findings.list();
    await merge.security.findings.list({
      repositoryId: 'mrp_1',
      teamId: 'mtm_1',
      kind: ['dependency', 'secret'],
      severity: ['critical', 'high'],
      status: ['open'],
      q: 'lodash',
      knownExploited: true,
      cursor: 'c1',
      limit: 50,
    });
    await merge.security.findings.list({ knownExploited: false });
    expect(calls.map((call) => call.path)).toEqual([
      '/merge/security/findings',
      '/merge/security/findings?repositoryId=mrp_1&teamId=mtm_1&kind=dependency%2Csecret&severity=critical%2Chigh&status=open&q=lodash&knownExploited=true&cursor=c1&limit=50',
      '/merge/security/findings',
    ]);
  });

  it('reads, triages, files issues for and explains findings', async () => {
    const { api, calls } = recordingApi();
    const merge = createWeldMergeApi(api);
    const triage = { status: 'dismissed', resolution: 'false_positive', note: null, dismissedUntil: null } as const;
    const bulk = { ids: ['mfd_1', 'mfd_2'], action: 'reopen' as const };
    await merge.security.findings.get('mfd_1');
    await merge.security.findings.update('mfd_1', triage);
    await merge.security.findings.bulk(bulk);
    await merge.security.findings.createIssue('mfd_1');
    await merge.security.findings.createIssues({ ids: ['mfd_1'] });
    await merge.security.findings.explain('mfd_1', { mode: 'explain' });
    expect(calls).toEqual([
      { method: 'GET', path: '/merge/security/findings/mfd_1', body: undefined },
      { method: 'PATCH', path: '/merge/security/findings/mfd_1', body: triage },
      { method: 'POST', path: '/merge/security/findings/bulk', body: bulk },
      { method: 'POST', path: '/merge/security/findings/mfd_1/issue', body: {} },
      { method: 'POST', path: '/merge/security/findings/issues', body: { ids: ['mfd_1'] } },
      { method: 'POST', path: '/merge/security/findings/mfd_1/explain', body: { mode: 'explain' } },
    ]);
  });

  it('lists and reads scans, reads and saves settings, and reads a pull request report', async () => {
    const { api, calls } = recordingApi();
    const merge = createWeldMergeApi(api);
    await merge.security.scans.list();
    await merge.security.scans.list({ repositoryId: 'mrp_1', pullRequestId: 'mpr_1', status: 'failed', cursor: 'c1', limit: 10 });
    await merge.security.scans.get('msc_1');
    await merge.security.settings.get();
    await merge.security.settings.update({ storeSnippets: false });
    await merge.security.pullRequest('mpr_1');
    expect(calls).toEqual([
      { method: 'GET', path: '/merge/security/scans', body: undefined },
      {
        method: 'GET',
        path: '/merge/security/scans?repositoryId=mrp_1&pullRequestId=mpr_1&status=failed&cursor=c1&limit=10',
        body: undefined,
      },
      { method: 'GET', path: '/merge/security/scans/msc_1', body: undefined },
      { method: 'GET', path: '/merge/security/settings', body: undefined },
      { method: 'PUT', path: '/merge/security/settings', body: { storeSnippets: false } },
      { method: 'GET', path: '/merge/pull-requests/mpr_1/security', body: undefined },
    ]);
  });

  it("starts a scan and lists a repository's dependencies", async () => {
    const { api, calls } = recordingApi();
    const merge = createWeldMergeApi(api);
    await merge.repositories.startScan('mrp_1');
    await merge.repositories.dependencies('mrp_1');
    await merge.repositories.dependencies('mrp_1', { q: 'react', ecosystem: 'npm', scope: 'runtime', direct: false, cursor: 'c1', limit: 25 });
    expect(calls).toEqual([
      { method: 'POST', path: '/merge/repositories/mrp_1/scans', body: {} },
      { method: 'GET', path: '/merge/repositories/mrp_1/dependencies', body: undefined },
      {
        method: 'GET',
        path: '/merge/repositories/mrp_1/dependencies?q=react&ecosystem=npm&scope=runtime&direct=false&cursor=c1&limit=25',
        body: undefined,
      },
    ]);
  });

  it('downloads the SBOM and VEX as raw responses', async () => {
    const { api } = recordingApi();
    const paths: string[] = [];
    const raw = new Response('{}');
    const merge = createWeldMergeApi({
      ...api,
      getRaw: (path: string) => {
        paths.push(path);
        return Promise.resolve(raw);
      },
    });
    expect(await merge.repositories.sbom('mrp_1', 'spdx')).toBe(raw);
    await merge.repositories.vex('mrp_1');
    expect(paths).toEqual(['/merge/repositories/mrp_1/sbom?format=spdx', '/merge/repositories/mrp_1/vex']);
  });
});
