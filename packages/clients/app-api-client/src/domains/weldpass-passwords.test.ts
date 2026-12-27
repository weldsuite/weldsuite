import { describe, expect, it } from 'vitest';
import { createWeldPassPasswordsApi } from './weldpass-passwords';
import { RESPONSE, recordingApi } from './recording-api.test-helper';

describe('WeldPass client: item templates', () => {
  const template = {
    name: 'Router',
    icon: 'router',
    type: 'login' as const,
    fields: [{ id: 'model', label: 'Model', kind: 'text' as const }],
  };

  it('lists, creates, updates and deletes them under /weldpass/templates', async () => {
    const { api, calls } = recordingApi();
    const client = createWeldPassPasswordsApi(api);

    expect(await client.listTemplates()).toBe(RESPONSE);
    await client.createTemplate(template);
    await client.updateTemplate('wpl_1', { name: 'Home router' });
    await client.deleteTemplate('wpl_1');

    expect(calls).toEqual([
      { method: 'GET', path: '/weldpass/templates', body: undefined },
      { method: 'POST', path: '/weldpass/templates', body: template },
      { method: 'PATCH', path: '/weldpass/templates/wpl_1', body: { name: 'Home router' } },
      { method: 'DELETE', path: '/weldpass/templates/wpl_1', body: undefined },
    ]);
  });
});

describe('WeldPass client: password health', () => {
  it('asks for leaked passwords only when told to', async () => {
    const { api, calls } = recordingApi();
    const client = createWeldPassPasswordsApi(api);

    await client.passwordHealth();
    await client.passwordHealth({ leaks: true });
    await client.workspaceLeaks();

    expect(calls.map((call) => call.path)).toEqual([
      '/weldpass/password-health',
      '/weldpass/password-health?leaks=true',
      '/weldpass/password-health/workspace',
    ]);
  });
});
