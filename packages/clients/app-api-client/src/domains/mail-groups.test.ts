import { describe, expect, it } from 'vitest';
import { createMailGroupsApi } from './mail-groups';
import { RESPONSE, recordingApi } from './recording-api.test-helper';

const INPUT = {
  name: 'Info',
  email: 'info@acme.nl',
  memberAccountIds: ['macc_1', 'macc_2'],
};

describe('mail groups client', () => {
  it('lists every group, or those one mailbox is a member of', async () => {
    const { api, calls } = recordingApi();
    const groups = createMailGroupsApi(api);
    expect(await groups.list()).toBe(RESPONSE);
    await groups.list({ accountId: 'macc_1' });
    expect(calls).toEqual([
      { method: 'GET', path: '/mail-groups', body: undefined },
      { method: 'GET', path: '/mail-groups?accountId=macc_1', body: undefined },
    ]);
  });

  it('reads, creates, updates and deletes one group', async () => {
    const { api, calls } = recordingApi();
    const groups = createMailGroupsApi(api);
    await groups.get('mgrp_1');
    await groups.create(INPUT);
    await groups.update('mgrp_1', { allowSendAs: false });
    await groups.delete('mgrp_1');
    expect(calls).toEqual([
      { method: 'GET', path: '/mail-groups/mgrp_1', body: undefined },
      { method: 'POST', path: '/mail-groups', body: INPUT },
      { method: 'PATCH', path: '/mail-groups/mgrp_1', body: { allowSendAs: false } },
      { method: 'DELETE', path: '/mail-groups/mgrp_1', body: undefined },
    ]);
  });
});
