import { describe, expect, it } from 'vitest';
import { createMailAiApi } from './mail-ai';
import { RESPONSE, recordingApi } from './recording-api.test-helper';

describe('mail AI client', () => {
  it('lists, reads and removes draft answers', async () => {
    const { api, calls } = recordingApi();
    const mailAi = createMailAiApi(api);
    expect(await mailAi.draftAnswers()).toBe(RESPONSE);
    await mailAi.draftAnswer('msg/1');
    await mailAi.removeDraftAnswer('msg/1');
    expect(calls.map(({ method, path }) => `${method} ${path}`)).toEqual([
      'GET /mail-ai/draft-answers',
      'GET /mail-ai/draft-answers/msg%2F1',
      'DELETE /mail-ai/draft-answers/msg%2F1',
    ]);
  });
});
