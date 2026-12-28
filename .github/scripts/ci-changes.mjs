#!/usr/bin/env node
/**
 * Decides which ci.yml jobs a pull request needs, from the files it changes.
 *
 * Every changed file is mapped to the workspace package it lives in. A package
 * is affected when it changed or depends, transitively and through any
 * dependency field, on a package that did. The areas, one per group of jobs:
 *
 *   libraries    a shared TypeScript package is affected (LIBRARY_PACKAGES):
 *                Type Check · packages and Unit · packages
 *   platform     apps/web/platform is affected: Type Check, Unit and Build · platform
 *   desktop      apps/desktop is affected
 *   packages     any package but the platform is affected: Build · packages
 *   rust         rust/ or another input of the Rust jobs changed (RUST_PATHS,
 *                RUST_PACKAGES): Rust · checks. Not the files under rust/
 *                that no Rust build or test reads (RUST_NOT_CODE: the deploy
 *                configuration, the Dockerfile, docs and Markdown).
 *   image        a file only the image build reads changed (IMAGE_PATHS):
 *                Rust · image and chart. It is the slowest job (it compiles
 *                the whole backend on a cache miss), and Rust · checks
 *                already compiles and tests the code it packages, so on a PR
 *                it runs only for the Dockerfile, the chart, the kind smoke
 *                test, the toolchain and the outside crates (the Cargo
 *                manifest and lockfile, but not when only WeldSuite's own
 *                crates changed in them), even when a global file
 *                such as pnpm-lock.yaml turns every other area on. Pushes to
 *                main build it every time, which is where a
 *                Docker-only break (the image also bundles the platform SPA
 *                and the sign portal) shows up.
 *   crossbuild   a file that can break the arm64 cross-build changed
 *                (CROSSBUILD_PATHS: the Dockerfile, the toolchain, the
 *                outside crates): Rust · image arm64. Decided like
 *                image, by its own paths alone.
 *   deploy       rust/deploy/ changed: Rust · deploy config
 *   upgrade      what a self-hosted install's upgrade runs changed
 *                (UPGRADE_PATHS: the chart, the kind harness, the migrations,
 *                `weldsuite migrate`): Rust · upgrade, which installs the
 *                newest release and upgrades it to the PR. Decided like
 *                image, by its own paths alone.
 *   callworker   the call worker (rust/bins/call-worker, its own Cargo workspace
 *                with libwebrtc) or the wire fixtures it shares with the call
 *                module changed (CALLWORKER_PATHS): Rust · call worker and
 *                Rust · call worker image (the Dockerfile's `call-worker`
 *                target, amd64 and arm64 cross-compiled).
 *                Decided like image, by its own paths alone; the main Rust
 *                jobs do not build it.
 *   native       the native apps or what they're built from changed
 *                (NATIVE_PATHS): Native · Android and Native · iOS. Nothing
 *                else reads those files, so they turn no other area on, except
 *                the OpenAPI files (CONTRACT_DIR): Rust tests hold the
 *                server's answers against them, so they turn rust on too.
 *
 * A change to locale files only reaches the packages that read them (see
 * I18N_DIR). Files every job reads (the lockfile, workspace and turbo config,
 * patches, the shared configs, ci.yml and its helpers) turn every area on, and
 * so does any other file outside a package unless it is known to be inert
 * (INERT). On a push, a manual run, or without a usable base, every area is on.
 *
 * Usage:
 *   node .github/scripts/ci-changes.mjs --base origin/main [--head HEAD]
 *   node .github/scripts/ci-changes.mjs --all
 * Prints the areas and why; writes `<area>=true|false` to GITHUB_OUTPUT and a
 * table to GITHUB_STEP_SUMMARY when those are set. Plain Node, no install.
 */

import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const AREAS = ['libraries', 'platform', 'desktop', 'packages', 'rust', 'image', 'crossbuild', 'deploy', 'upgrade', 'native', 'callworker'];

/** Read by every job: a change here runs everything. */
const GLOBAL = [
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'turbo.json',
  'tsconfig.json',
  '.npmrc',
  '.eslintrc.js',
  'patches/',
  'packages/config/',
  '.github/workflows/ci.yml',
  '.github/actions/setup-monorepo/',
  '.github/scripts/ci-changes.mjs',
];

/**
 * Outside every package and read by no job but Lint, which always runs.
 * A path ending in "/" is a folder.
 */
const INERT = [
  'docs/',
  '.claude/',
  '.agents/',
  '.cursor/',
  '.cursor-plugin/',
  '.design-sync/',
  '.vscode/',
  '.github/',
  'scripts/',
  '.gitignore',
  '.gitleaks.toml',
  'eslint.sonar.config.mjs',
  'skills-lock.json',
  'LICENSE',
];
/** Inert wherever they are, inside a package too. */
const INERT_NAMES = new Set(['README.md', 'CLAUDE.md', 'AGENTS.md', 'CHANGELOG.md']);

const isInert = (file) =>
  INERT_NAMES.has(path.posix.basename(file)) ||
  (!file.includes('/') && file.endsWith('.md')) ||
  startsWithAny(file, INERT);

/**
 * The native iOS and Android apps (plan native-mobile-apps.md), the OpenAPI
 * files, strings and tokens they're built from, and their generator.
 * Outside every package; only the Native jobs read them.
 */
const NATIVE_PATHS = ['apps/ios/', 'apps/android/', 'apps/mobile-shared/', 'scripts/mobile/'];

/**
 * Files inside a package that the native generator reads as well: WeldPass's
 * built-in template catalog. They start the Native jobs and their package's.
 */
const NATIVE_PACKAGE_FILES = ['packages/clients/app-api-client/src/schemas/weldpass-templates.json'];

/**
 * The API contract the native apps are generated from. Rust · checks reads it
 * too: `weldsuite_kit::openapi_contract` tests the server's answers against
 * it (`cargo test`).
 */
const CONTRACT_DIR = 'apps/mobile-shared/openapi/';

/** What the libraries jobs type-check and test. Keep in step with ci.yml. */
const LIBRARY_PACKAGES = ['packages/core/*', 'packages/domains/*'];

/**
 * What the Rust jobs read besides rust/: the realtime parity test and the
 * collab-rooms image. That image bundles the docs, sheets and board rooms
 * from their domain packages, which the package graph finds through
 * collab-rooms' dependencies.
 */
const RUST_PATHS = [
  'rust/',
  'scripts/rust-',
  // The WeldForms engine's fixtures are also run by rust/modules/forms (ADR FORMS-003).
  'packages/core/forms-engine/',
];
const RUST_PACKAGES = ['packages/core/realtime', 'apps/tools/collab-rooms'];

/**
 * The master and tenant migrations (ADR DATA-019). They lived in @weldsuite/db
 * until the schema moved to Rust, and the TypeScript tests that apply the
 * journal still depend on that package (its pglite harness,
 * `@weldsuite/db/testing/pglite`). A changed migration counts as a change to
 * it, so those suites run.
 */
const MIGRATIONS_DIR = 'rust/migrations/';
const MIGRATIONS_PACKAGE = 'packages/core/db';

/**
 * Under rust/, but read by no Rust build or test (no `include_str!`, no test
 * reads them): the deploy configuration (the "deploy" area, and the image
 * area for the chart), the image's Dockerfile and helpers (the image area),
 * the docs. Markdown anywhere under rust/ counts too. The call worker is its
 * own Cargo workspace, outside the backend's (the "callworker" area).
 */
const RUST_NOT_CODE = ['rust/bins/call-worker/', 'rust/deploy/', 'rust/docs/', 'rust/Dockerfile', 'rust/Dockerfile.dockerignore', 'rust/docker/'];
const isRustNotCode = (file) => startsWithAny(file, RUST_NOT_CODE) || (file.startsWith('rust/') && file.endsWith('.md'));

/** What Rust · deploy config (rust/deploy/validate.sh) reads: Flux, OpenTofu, the charts. */
const DEPLOY_PATHS = ['rust/deploy/'];

/**
 * What only Rust · image and chart reads, or what can break it while
 * Rust · checks passes: the Dockerfile and its helpers, the chart and the kind
 * smoke test, the MX image, and the toolchain and Cargo manifest and lockfile
 * (a new dependency may need a system library the build image lacks; see
 * INTERNAL_CARGO for the changes to those two that don't count).
 * On a PR the job builds the `ci-image` profile; a [profile.release] change
 * is built by the next push to main. ci.yml is here so a change to the job
 * itself is tested.
 */
const IMAGE_PATHS = [
  'rust/Dockerfile',
  'rust/Dockerfile.dockerignore',
  'rust/docker/',
  'rust/deploy/helm/',
  'rust/deploy/kind/',
  'rust/deploy/haraka/',
  'rust/deploy/sandbox/',
  'rust/rust-toolchain.toml',
  'rust/Cargo.toml',
  'rust/Cargo.lock',
  'rust/.cargo/',
  '.github/workflows/ci.yml',
];

/**
 * What the call worker's jobs build and test: the crate, the fixtures it
 * parses, and what pins its toolchain and licences, and the Dockerfile that
 * builds its image (the arm64 job). ci.yml is here so a change to the jobs
 * themselves is tested.
 */
const CALLWORKER_PATHS = [
  'rust/bins/call-worker/',
  'rust/Dockerfile',
  'rust/Dockerfile.dockerignore',
  'rust/modules/call/tests/fixtures/call-worker/',
  'rust/deny.toml',
  'rust/rust-toolchain.toml',
  '.github/workflows/ci.yml',
];

/**
 * What can break the backend's arm64 cross-build (Rust · image arm64, the
 * Dockerfile's `build` stage for linux/arm64) while the amd64 build passes:
 * the Dockerfile, the toolchain, and the Cargo manifest, lockfile and config
 * (a new crate with C code, a linker setting).
 */
const CROSSBUILD_PATHS = [
  'rust/Dockerfile',
  'rust/Dockerfile.dockerignore',
  'rust/rust-toolchain.toml',
  'rust/Cargo.toml',
  'rust/Cargo.lock',
  'rust/.cargo/',
  '.github/workflows/ci.yml',
];

/**
 * The Cargo workspace files change whenever one WeldSuite crate starts or
 * stops using another, and that can't break an image build the Rust checks
 * pass: 40 of the 44 merges that changed Cargo.lock from 13 to 27 December
 * 2026 changed no outside crate, and each of their pull requests built the
 * images. So for the image and crossbuild areas these files count only when
 * what is left of them here changed: Cargo.lock without the workspace's own
 * crates (the packages with no `source`), and Cargo.toml without the lines
 * that name them, comments and blank lines.
 */
const INTERNAL_CARGO = {
  'rust/Cargo.lock': (text) =>
    text
      .split('[[package]]')
      .filter((entry, index) => index === 0 || /^source = /m.test(entry))
      .join('[[package]]'),
  'rust/Cargo.toml': (text) =>
    text
      .split('\n')
      .filter((line) => line.trim() && !line.startsWith('#') && !/^weldsuite-[\w-]+ = \{ path = "[^"]+" \}$/.test(line))
      .join('\n'),
};

/** The changed files, without the Cargo files in which only WeldSuite's own crates changed. */
function withoutInternalCargo(files, base, head) {
  if (!files.some((file) => file in INTERNAL_CARGO)) return files;
  try {
    const from = git(['merge-base', base, head]).trim();
    const outside = (rev, file) => INTERNAL_CARGO[file](git(['show', `${rev}:${file}`]));
    return files.filter((file) => !(file in INTERNAL_CARGO) || outside(from, file) !== outside(head, file));
  } catch {
    return files; // can't compare (a file added or removed, say): they count
  }
}

/**
 * What an upgrade of a self-hosted install runs (Rust · upgrade,
 * rust-upgrade.yml): the chart and its migration Job, the kind harness, the
 * migrations, and `weldsuite migrate` with its install state and skip guard.
 * ci.yml and the workflow are here so a change to the job itself is tested.
 */
const UPGRADE_PATHS = [
  'rust/deploy/helm/',
  'rust/deploy/kind/',
  'rust/migrations/',
  'rust/bins/weldsuite/src/migrate.rs',
  'rust/bins/weldsuite/src/install_state.rs',
  '.github/workflows/rust-upgrade.yml',
  '.github/workflows/ci.yml',
];

/**
 * Locale files are mostly imported one at a time
 * (`@weldsuite/i18n/locales/en/emails`), and nearly every UI change adds
 * strings to one. A change confined to locale files reaches only the packages
 * that import the package root, another entry, or that very locale file, not
 * every package that lists @weldsuite/i18n.
 */
const I18N_DIR = 'packages/core/i18n';
const LOCALE_FILE = /^packages\/core\/i18n\/src\/locales\/([^/]+\/[^/]+)\.ts$/;

/** Whether `dir` reads none of the changed locale files, judged by its import specifiers. */
function sparedByLocales(dir, locales) {
  let specifiers;
  try {
    // Quoted, so a path in a comment doesn't count.
    specifiers = git(['grep', '-h', '-o', '-E', `['"]@weldsuite/i18n[A-Za-z0-9_./-]*['"]`, '--', dir, ':!*package.json']);
  } catch (err) {
    if (err.status === 1) return true; // no match: the package never imports it
    throw err;
  }
  return specifiers
    .split('\n')
    .filter(Boolean)
    .every((s) => {
      const locale = /^.@weldsuite\/i18n\/locales\/([^/]+\/[^/]+).$/.exec(s);
      return locale !== null && !locales.has(locale[1]);
    });
}

/** `*` matches within one path segment. */
function globToRegExp(glob) {
  const body = glob
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('[^/]*');
  return new RegExp(`^${body}$`);
}

const matchesAny = (dir, globs) => globs.some((glob) => globToRegExp(glob).test(dir));
const startsWithAny = (file, prefixes) =>
  prefixes.some((prefix) => (prefix.endsWith('/') || prefix.endsWith('-') ? file.startsWith(prefix) : file === prefix));

function git(args) {
  return execFileSync('git', args, {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
  });
}

/** The `packages:` globs of pnpm-workspace.yaml, `!` exclusions included. */
function workspaceGlobs() {
  const yaml = readFileSync(path.join(repoRoot, 'pnpm-workspace.yaml'), 'utf8');
  const globs = [];
  let inPackages = false;
  for (const line of yaml.split('\n')) {
    if (/^packages:\s*$/.test(line)) {
      inPackages = true;
      continue;
    }
    if (!inPackages) continue;
    const item = /^\s+-\s+["']?([^"'#]+?)["']?\s*(#.*)?$/.exec(line);
    if (item) globs.push(item[1]);
    else if (line.trim() && !line.trim().startsWith('#')) break;
  }
  return globs;
}

/** Workspace packages: folder → { name, deps }. */
function workspacePackages() {
  const globs = workspaceGlobs();
  const include = globs.filter((g) => !g.startsWith('!'));
  const exclude = globs.filter((g) => g.startsWith('!')).map((g) => g.slice(1));
  const manifests = git(['ls-files', '--', 'package.json', '*/package.json']).split('\n').filter(Boolean);
  const packages = new Map();
  for (const manifest of manifests) {
    const dir = path.posix.dirname(manifest);
    if (!matchesAny(dir, include) || matchesAny(dir, exclude)) continue;
    const json = JSON.parse(readFileSync(path.join(repoRoot, manifest), 'utf8'));
    const deps = new Set();
    for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
      for (const dep of Object.keys(json[field] ?? {})) deps.add(dep);
    }
    packages.set(dir, { name: json.name, deps });
  }
  return packages;
}

/** The deepest package folder holding `file`, or undefined. */
function packageOf(file, dirs) {
  let best;
  for (const dir of dirs) {
    if (file.startsWith(`${dir}/`) && (!best || dir.length > best.length)) best = dir;
  }
  return best;
}

/** Changed packages plus everything that depends on them, except along edges `spared` cuts. */
function affectedPackages(changed, packages, spared) {
  const dirByName = new Map([...packages].map(([dir, pkg]) => [pkg.name, dir]));
  const dependents = new Map();
  for (const [dir, pkg] of packages) {
    for (const dep of pkg.deps) {
      const depDir = dirByName.get(dep);
      if (!depDir) continue;
      if (!dependents.has(depDir)) dependents.set(depDir, new Set());
      dependents.get(depDir).add(dir);
    }
  }
  const affected = new Set(changed);
  const queue = [...changed];
  while (queue.length) {
    const from = queue.pop();
    for (const dir of dependents.get(from) ?? []) {
      if (affected.has(dir) || spared(from, dir)) continue;
      affected.add(dir);
      queue.push(dir);
    }
  }
  return affected;
}

function allAreas(reason) {
  return Object.fromEntries(AREAS.map((area) => [area, [reason]]));
}

/**
 * area → the reasons it is on (an empty list means off). The image,
 * crossbuild and upgrade areas are decided by their own paths alone, whatever
 * turned the other areas on.
 */
function decide(files, base, head) {
  const reasons = decideAreas(files);
  const buildInputs = withoutInternalCargo(files, base, head);
  reasons.image = buildInputs.filter((f) => startsWithAny(f, IMAGE_PATHS)).map((f) => `${f} is read by the image build`);
  reasons.crossbuild = buildInputs
    .filter((f) => startsWithAny(f, CROSSBUILD_PATHS))
    .map((f) => `${f} can break the arm64 cross-build`);
  reasons.callworker = files
    .filter((f) => startsWithAny(f, CALLWORKER_PATHS))
    .map((f) => `${f} is built by the call worker job`);
  reasons.upgrade = files
    .filter((f) => startsWithAny(f, UPGRADE_PATHS))
    .map((f) => `${f} is part of a self-hosted upgrade`);
  return reasons;
}

function decideAreas(files) {
  const reasons = Object.fromEntries(AREAS.map((area) => [area, []]));
  const on = (area, why) => reasons[area].push(why);

  const global = files.filter((f) => startsWithAny(f, GLOBAL));
  if (global.length) return allAreas(`${global[0]} is read by every job`);

  const packages = workspacePackages();
  const dirs = [...packages.keys()];
  const changed = new Set();
  const contract = [];
  for (const file of files) {
    if (INERT_NAMES.has(path.posix.basename(file))) continue;
    if (startsWithAny(file, DEPLOY_PATHS)) on('deploy', file);
    if (startsWithAny(file, NATIVE_PATHS)) {
      on('native', file);
      if (file.startsWith(CONTRACT_DIR)) contract.push(file);
      continue;
    }
    if (NATIVE_PACKAGE_FILES.includes(file)) on('native', file);
    // The image's files are decided in decide(), by IMAGE_PATHS.
    if (isRustNotCode(file)) continue;
    const rust = startsWithAny(file, RUST_PATHS);
    if (rust) on('rust', file);
    else if (isInert(file)) continue;
    if (file.startsWith(MIGRATIONS_DIR) && packages.has(MIGRATIONS_PACKAGE)) changed.add(MIGRATIONS_PACKAGE);
    const dir = packageOf(file, dirs);
    if (dir) changed.add(dir);
    else if (!rust) return allAreas(`${file} is outside every package and not known to be inert`);
  }

  const i18nFiles = files.filter((f) => f.startsWith(`${I18N_DIR}/`) && !INERT_NAMES.has(path.posix.basename(f)));
  const locales = i18nFiles.length > 0 && i18nFiles.every((f) => LOCALE_FILE.test(f))
    ? new Set(i18nFiles.map((f) => LOCALE_FILE.exec(f)[1]))
    : null;
  const spared = (from, to) => from === I18N_DIR && locales !== null && sparedByLocales(to, locales);

  for (const dir of [...affectedPackages(changed, packages, spared)].sort()) {
    const why = changed.has(dir) ? `${dir} changed` : `${dir} depends on a changed package`;
    if (matchesAny(dir, LIBRARY_PACKAGES)) on('libraries', why);
    if (dir === 'apps/web/platform') on('platform', why);
    else on('packages', why);
    if (dir === 'apps/desktop') on('desktop', why);
    if (matchesAny(dir, RUST_PACKAGES)) on('rust', why);
  }
  for (const file of contract) on('rust', `${file} is the API contract the Rust tests check`);
  return reasons;
}

function changedFiles(base, head) {
  try {
    // --no-renames lists both sides of a move, and needs no file contents
    // (the CI checkout is blobless).
    return git(['diff', '--name-only', '--no-renames', `${base}...${head}`]).split('\n').filter(Boolean);
  } catch {
    return null;
  }
}

const flag = (name) => {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
};
const base = flag('--base');
const head = flag('--head') ?? 'HEAD';

let reasons;
if (process.argv.includes('--all') || !base) {
  reasons = allAreas('not a pull request');
} else {
  const files = changedFiles(base, head);
  reasons = files === null ? allAreas(`no usable base (${base})`) : decide(files, base, head);
  if (files !== null) console.log(`${files.length} files changed since ${base}.`);
}

for (const area of AREAS) {
  const list = reasons[area];
  const more = list.length > 1 ? ` (+${list.length - 1} more)` : '';
  console.log(`${area.padEnd(12)} ${list.length ? 'run ' : 'skip'}  ${list[0] ?? ''}${more}`);
}

if (process.env.GITHUB_OUTPUT) {
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    AREAS.map((area) => `${area}=${reasons[area].length > 0}\n`).join(''),
  );
}
if (process.env.GITHUB_STEP_SUMMARY) {
  const rows = AREAS.map((area) => {
    const list = reasons[area];
    return `| ${area} | ${list.length ? 'run' : 'skip'} | ${list.slice(0, 3).join('<br>')}${list.length > 3 ? `<br>+${list.length - 3} more` : ''} |`;
  });
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    ['### CI areas', '', '| Area | | Why |', '| --- | --- | --- |', ...rows, ''].join('\n'),
  );
}
