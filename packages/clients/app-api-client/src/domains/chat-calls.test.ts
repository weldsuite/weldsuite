import { describe, expect, it } from 'vitest';
import { createChatCallsApi } from './chat-calls';
import { RESPONSE, recordingApi } from './recording-api.test-helper';

describe('WeldChat calls client: leaving', () => {
  it('names the connection that leaves, so a 1:1 call hangs up for the other person too', async () => {
    const { api, calls } = recordingApi();
    expect(await createChatCallsApi(api).leave('call_1', 'user_me~n1')).toBe(RESPONSE);
    expect(calls).toEqual([
      { method: 'POST', path: '/chat-calls/call_1/leave', body: { participantId: 'user_me~n1' } },
    ]);
  });

  it('sends an empty body without a connection to name', async () => {
    const { api, calls } = recordingApi();
    await createChatCallsApi(api).leave('call_1');
    expect(calls).toEqual([{ method: 'POST', path: '/chat-calls/call_1/leave', body: {} }]);
  });
});
