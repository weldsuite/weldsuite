import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { copyTemplateDir, substitute, templatesRoot } from './templates.js';

test('substitute replaces known placeholders only', () => {
  assert.equal(substitute('Hello {{APP_NAME}}', { APP_NAME: 'Acme' }), 'Hello Acme');
  assert.equal(substitute('{{UNKNOWN}}', {}), '{{UNKNOWN}}');
});

test('app scaffold renames _github to .github and includes deploy workflow', async () => {
  const dest = await mkdtemp(join(tmpdir(), 'weld-cli-scaffold-'));
  try {
    const written = await copyTemplateDir(join(templatesRoot(), 'app'), dest, {
      APP_NAME: 'CI Demo',
      APP_CODE: 'ci-demo',
    });
    assert.ok(written.includes('.github/workflows/deploy-weld-app.yml'));
    assert.ok(!written.some((path) => path.startsWith('_github/')));

    const workflow = await readFile(join(dest, '.github/workflows/deploy-weld-app.yml'), 'utf8');
    assert.match(workflow, /weld app deploy --github/);
    assert.match(workflow, /id-token: write/);
    // Only the store review step needs a key.
    assert.match(workflow, /WELD_API_KEY/);
    assert.match(workflow, /user-apps:manage/);
  } finally {
    await rm(dest, { recursive: true, force: true });
  }
});

test('app scaffold builds its first screen from the UI kit', async () => {
  const dest = await mkdtemp(join(tmpdir(), 'weld-cli-scaffold-'));
  try {
    const written = await copyTemplateDir(join(templatesRoot(), 'app'), dest, {
      APP_NAME: 'Kit Demo',
      APP_CODE: 'kit-demo',
    });
    const read = (path: string) => readFile(join(dest, path), 'utf8');

    // The record list and its panel, as WeldCRM draws them.
    const app = await read('src/App.tsx');
    assert.match(app, /from '@weldsuite\/app-sdk\/ui'/);
    assert.match(app, /<SplitView/);
    assert.match(app, /<EntityGrid/);
    const panel = await read('src/ItemPanel.tsx');
    for (const part of ['<DetailPanel ', '<Tabs ', '<PropertyList>']) {
      assert.ok(panel.includes(part), `ItemPanel.tsx uses ${part}`);
    }

    // The kit's styles and its icon peer are wired in.
    assert.match(await read('src/main.tsx'), /import '@weldsuite\/app-sdk\/ui\/styles\.css'/);
    assert.match(await read('index.html'), /<body class="wui-root">/);
    const pkg = JSON.parse(await read('package.json')) as { dependencies: Record<string, string> };
    assert.ok(pkg.dependencies['@weldsuite/app-sdk']);
    assert.ok(pkg.dependencies['lucide-react']);

    // Every placeholder is filled in.
    const contents = await Promise.all(written.map(read));
    assert.deepEqual(
      written.filter((_, index) => /\{\{[A-Z0-9_]+\}\}/.test(contents[index])),
      [],
    );
  } finally {
    await rm(dest, { recursive: true, force: true });
  }
});
