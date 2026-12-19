import { describe, expect, it } from 'vitest';
import { createWorkspaceExportsApi } from './workspace-exports';
import { RESPONSE, recordingApi } from './recording-api.test-helper';

describe('workspace exports client', () => {
  it('lists, starts, asks for a download link and deletes on /workspace-exports', async () => {
    const { api, calls } = recordingApi();
    const exports = createWorkspaceExportsApi(api);

    await expect(exports.list()).resolves.toBe(RESPONSE);
    await exports.create();
    await exports.download('wsexp_1');
    await exports.remove('wsexp_1');

    expect(calls).toEqual([
      { method: 'GET', path: '/workspace-exports', body: undefined },
      { method: 'POST', path: '/workspace-exports', body: {} },
      { method: 'POST', path: '/workspace-exports/wsexp_1/download', body: {} },
      { method: 'DELETE', path: '/workspace-exports/wsexp_1', body: undefined },
    ]);
  });

  it('escapes the id in the path', async () => {
    const { api, calls } = recordingApi();
    await createWorkspaceExportsApi(api).remove('a/b?c');
    expect(calls[0]?.path).toBe('/workspace-exports/a%2Fb%3Fc');
  });
});
