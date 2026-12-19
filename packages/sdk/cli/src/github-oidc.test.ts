import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gitDeployAudience, githubOidcAvailable, githubOidcToken } from './github-oidc.js';

const env = {
  ACTIONS_ID_TOKEN_REQUEST_URL: 'https://pipelines.actions.githubusercontent.com/abc/idtoken?api-version=2.0',
  ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'runner-token',
};

test('a job without id-token: write has no OIDC token', () => {
  assert.equal(githubOidcAvailable({}), false);
  assert.equal(githubOidcAvailable({ ACTIONS_ID_TOKEN_REQUEST_URL: env.ACTIONS_ID_TOKEN_REQUEST_URL }), false);
  assert.equal(githubOidcAvailable(env), true);
});

test('asks GitHub for a token for the API origin', async () => {
  let asked: { url: string; authorization: string | null } | undefined;
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    asked = {
      url: String(input),
      authorization: new Headers(init?.headers).get('authorization'),
    };
    return new Response(JSON.stringify({ value: 'eyJ.token' }), { status: 200 });
  }) as typeof fetch;

  const token = await githubOidcToken('https://api.weldsuite.eu', env, fetchImpl);

  assert.equal(token, 'eyJ.token');
  const url = new URL(asked?.url ?? '');
  assert.equal(url.searchParams.get('api-version'), '2.0');
  assert.equal(url.searchParams.get('audience'), 'https://api.weldsuite.eu');
  assert.equal(asked?.authorization, 'bearer runner-token');
});

test('asks the server which audience it wants', async () => {
  let asked = '';
  const fetchImpl = (async (input: string | URL | Request) => {
    asked = String(input);
    return Response.json({ data: { issuer: 'https://token.actions.githubusercontent.com', audience: 'https://app.weldsuite.eu' } });
  }) as typeof fetch;

  assert.equal(await gitDeployAudience('https://api.weldsuite.eu', fetchImpl), 'https://app.weldsuite.eu');
  assert.equal(asked, 'https://api.weldsuite.eu/v1/user-apps/git-deploys');

  const old = (async () => new Response('', { status: 404 })) as typeof fetch;
  await assert.rejects(gitDeployAudience('https://api.weldsuite.eu', old), /WELD_API_KEY/);
  const off = (async () =>
    Response.json({ error: { code: 'unavailable', message: 'not configured' } }, { status: 503 })) as typeof fetch;
  await assert.rejects(gitDeployAudience('https://api.weldsuite.eu', off), /not configured/);
});

test('fails clearly outside Actions or on a refusal', async () => {
  await assert.rejects(githubOidcToken('https://api.weldsuite.eu', {}), /id-token: write/);
  const refused = (async () => new Response('no', { status: 403 })) as typeof fetch;
  await assert.rejects(githubOidcToken('https://api.weldsuite.eu', env, refused), /HTTP 403/);
  const empty = (async () => new Response('{}', { status: 200 })) as typeof fetch;
  await assert.rejects(githubOidcToken('https://api.weldsuite.eu', env, empty), /without an OIDC token/);
});
