import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseArgs } from '../args.js';
import { bundleIconProblem, deploysFromGithub, formatBytes, readBundle } from './deploy.js';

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

test('an icon the manifest names in the bundle must be in the build output, and small', () => {
  const icon = { path: 'icon.svg', bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') };
  assert.equal(bundleIconProblem({ icon: 'icon.svg' }, [icon]), null);
  assert.equal(bundleIconProblem({ icon: 'Dumbbell' }, []), null);
  assert.equal(bundleIconProblem({}, []), null);
  assert.match(bundleIconProblem({ icon: 'icon.svg' }, []) ?? '', /public\/icon\.svg/);
  const large = { path: 'icon.png', bytes: Buffer.alloc(512 * 1024 + 1) };
  assert.match(bundleIconProblem({ icon: 'icon.png' }, [large]) ?? '', /at most/);
});

test('a bundle is read only when it is there, has files and holds the icon it names', async () => {
  const root = await mkdtemp(join(tmpdir(), 'weld-bundle-'));
  try {
    const dist = join(root, 'dist');
    await assert.rejects(readBundle(dist, {}), /does not exist/);
    await mkdir(dist);
    await assert.rejects(readBundle(dist, {}), /is empty/);
    await writeFile(join(dist, 'index.html'), '<!doctype html>');
    await assert.rejects(readBundle(dist, { icon: 'icon.svg' }), /no such file/);
    await writeFile(join(dist, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    const files = await readBundle(dist, { icon: 'icon.svg' });
    assert.deepEqual(files.map((file) => file.path).sort(), ['icon.svg', 'index.html']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
