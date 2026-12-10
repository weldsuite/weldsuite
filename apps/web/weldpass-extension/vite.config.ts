import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { build, defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defaultServerFrom } from './src/lib/build-config';
import { buildManifest, ICON_SIZES } from './src/manifest/manifest';

const root = __dirname;
const localesDir = path.join(root, 'src', 'locales');

/** Every language the extension ships: one `src/locales/<lang>.json` each. */
function localeFiles(): Array<[locale: string, messages: unknown]> {
  return readdirSync(localesDir)
    .filter((name) => name.endsWith('.json'))
    .map((name) => [name.slice(0, -'.json'.length), JSON.parse(readFileSync(path.join(localesDir, name), 'utf8'))]);
}
/** The Playwright run builds into its own folder, so it never clobbers `dist/`. */
const outDir = process.env.WELDPASS_OUT_DIR || 'dist';
const alias = { '@': path.resolve(root, './src') };

/**
 * Emits `manifest.json` and Chrome's `_locales/`, then builds the content
 * scripts. Content scripts can't be ES modules, so each is its own IIFE build
 * into the same `dist/`, after the pages and the worker: `content.js`, and
 * `passkey-page.js`, the page-world script (ADR PASS-013).
 */
function extensionFiles(mode: string, env: Record<string, string>): Plugin {
  return {
    name: 'weldpass-extension-files',
    generateBundle() {
      const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as {
        version: string;
      };
      const hasIcons = ICON_SIZES.every((size) =>
        existsSync(path.join(root, 'public', 'icons', `icon-${size}.png`)),
      );
      const manifest = buildManifest({
        version,
        defaultServer: defaultServerFrom(env),
        store: mode === 'store',
        extensionKey: env.VITE_EXTENSION_KEY,
        hasIcons,
      });
      this.emitFile({
        type: 'asset',
        fileName: 'manifest.json',
        source: `${JSON.stringify(manifest, null, 2)}\n`,
      });
      for (const [locale, messages] of localeFiles()) {
        this.emitFile({
          type: 'asset',
          fileName: `_locales/${locale}/messages.json`,
          source: `${JSON.stringify(messages, null, 2)}\n`,
        });
      }
    },
    async closeBundle() {
      const scripts = [
        { entry: 'src/content/index.ts', name: 'weldpassContent', file: 'content.js' },
        { entry: 'src/page/passkey-entry.ts', name: 'weldpassPasskeys', file: 'passkey-page.js' },
      ];
      for (const script of scripts) {
        await build({
          configFile: false,
          root,
          mode,
          logLevel: 'warn',
          envPrefix: 'VITE_',
          resolve: { alias },
          define: { 'process.env.NODE_ENV': JSON.stringify(mode === 'development' ? 'development' : 'production') },
          build: {
            outDir,
            emptyOutDir: false,
            target: 'chrome116',
            minify: mode !== 'development',
            sourcemap: false,
            lib: {
              entry: path.resolve(root, script.entry),
              formats: ['iife'],
              name: script.name,
              fileName: () => script.file,
            },
            rollupOptions: { output: { extend: true } },
          },
        });
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, root, 'VITE_');

  return {
    // Relative asset URLs: pages are served from chrome-extension://<id>/.
    base: './',
    plugins: [react(), tailwindcss(), extensionFiles(mode, env)],
    resolve: { alias },
    envPrefix: 'VITE_',
    build: {
      outDir,
      emptyOutDir: true,
      target: 'chrome116',
      // Extension pages may not run inline scripts, so no preload polyfill.
      modulePreload: { polyfill: false },
      rollupOptions: {
        input: {
          popup: path.resolve(root, 'popup.html'),
          settings: path.resolve(root, 'settings.html'),
          menu: path.resolve(root, 'menu.html'),
          prompt: path.resolve(root, 'prompt.html'),
          passkey: path.resolve(root, 'passkey.html'),
          background: path.resolve(root, 'src/background/index.ts'),
        },
        output: {
          // The manifest names the worker by a fixed path.
          entryFileNames: (chunk) => (chunk.name === 'background' ? 'background.js' : 'assets/[name]-[hash].js'),
        },
      },
    },
  };
});
