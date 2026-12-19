import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseArgs } from '../args.js';
import { deploysFromGithub, formatBytes } from './deploy.js';

const actions = {
  ACTIONS_ID_TOKEN_REQUEST_URL: 'https://pipelines.actions.githubusercontent.com/abc/idtoken',
  ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'runner-token',
};

test('deploys from GitHub when asked, or in an Actions job that may ask for a token and has no key', () => {
  assert.equal(deploysFromGithub(parseArgs(['app', 'deploy', '--github']), {}), true);
  assert.equal(deploysFromGithub(parseArgs(['app', 'deploy']), actions), true);
  assert.equal(deploysFromGithub(parseArgs(['app', 'deploy']), { ...actions, WELD_API_KEY: 'wsk_x' }), false);
  assert.equal(deploysFromGithub(parseArgs(['app', 'deploy']), {}), false);
  assert.equal(deploysFromGithub(parseArgs(['app', 'deploy', '--github', '--skip-build']), {}), true);
});

test('sizes read in the unit that fits', () => {
  assert.equal(formatBytes(512), '512 B');
  assert.match(formatBytes(2048), /KB$/);
  assert.equal(formatBytes(3 * 1024 * 1024), '3.00 MB');
});
