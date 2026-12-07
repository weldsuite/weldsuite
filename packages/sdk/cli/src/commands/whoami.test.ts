import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { run } from './whoami.js';

let root = '';

beforeEach(() => {
  // No stored login: the override is all there is.
  root = mkdtempSync(join(tmpdir(), 'weld-whoami-'));
  process.env.XDG_CONFIG_HOME = root;
});

afterEach(() => {
  mock.restoreAll();
  rmSync(root, { recursive: true, force: true });
  delete process.env.WELD_API_KEY;
  delete process.env.XDG_CONFIG_HOME;
});

/** What `weld whoami` prints. */
async function printed(): Promise<string> {
  const log = mock.method(console, 'log', () => undefined);
  await run({ positionals: [], flags: {} });
  return log.mock.calls.map((call) => String(call.arguments[0])).join('\n');
}

describe('weld whoami', () => {
  it('names a WELD_API_KEY override without printing any of the key', async () => {
    process.env.WELD_API_KEY = 'wsk_0123456789abcdef0123456789abcdef';
    const out = await printed();
    assert.match(out, /environment WELD_API_KEY/);
    assert.match(out, /Key: wsk_…$/m);
    assert.ok(!out.includes('0123'), out);
  });

  it('says when the override is not a wsk_ key, again without any of it', async () => {
    process.env.WELD_API_KEY = 'sk_live_secretvalue';
    const out = await printed();
    assert.match(out, /Key: not a wsk_… key/);
    assert.ok(!out.includes('secretvalue'), out);
  });
});
