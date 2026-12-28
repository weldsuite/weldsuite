#!/usr/bin/env node
/**
 * Test coverage for the SonarQube Cloud scan of the files a branch changes
 * (.github/workflows/sonarqube.yml), so the quality gate's "Coverage on New
 * Code" measures what the tests cover instead of reading 0%.
 *
 *   pnpm sonar:changed [<base-ref>] && pnpm sonar:coverage
 *
 * Reads .sonar-changed/coverage-sources.json (scripts/sonar-changed.mjs): the
 * changed source files outside sonar.coverage.exclusions. For each workspace
 * that has some and runs Vitest with @vitest/coverage-v8, it runs the tests
 * related to them (`vitest related`: every test that imports one, directly or
 * through other modules) with coverage of those files only. A workspace whose
 * `test` script runs `node --test` (the CLI) has no `related`, so its whole
 * suite runs, under node's own coverage; those suites are small. The lcov
 * records of the changed files, their paths made repo-relative, go to
 * .sonar-changed/lcov/ and into the scan settings as
 * sonar.javascript.lcov.reportPaths.
 *
 * Only related tests run, not whole suites, to keep the scan short (ADR
 * OPS-010); a change to a module most of a workspace imports still runs most
 * of its tests, which may not fit the time budget, and a run that is cut off
 * writes no report at all. So the tests in the folders of the changed files run
 * first, in every workspace before any wider run, with a report of their own
 * that stays when the wider run times out; the scan adds the two together. A changed file no test reaches is reported at 0%, as Sonar
 * counts it anyway. A workspace with neither is skipped with a warning (Sonar
 * then counts its changed lines as uncovered). Failing tests don't stop the
 * scan: the run keeps what it covered, and the unit test jobs report the
 * failures.
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = '.sonar-changed';
const SETTINGS = `${OUT_DIR}/sonar-project.properties`;
const SOURCES = `${OUT_DIR}/coverage-sources.json`;
const LCOV_DIR = `${OUT_DIR}/lcov`;
// Inside the workspace; `coverage/` is ignored by git and by the scan.
const REPORTS_DIR = 'coverage/sonar';
const VITEST_CONFIGS = ['vitest.config.ts', 'vitest.config.mts', 'vitest.config.js', 'vitest.config.mjs'];
// All workspaces together, inside the job's 30 minutes with the scan after.
const BUDGET_MS = 20 * 60 * 1000;
// Coverage instrumentation slows tests down; don't let it fail them on time.
const TEST_TIMEOUT_MS = 30_000;

if (!existsSync(path.join(repo, SOURCES)) || !existsSync(path.join(repo, SETTINGS))) {
  console.error(`Run scripts/sonar-changed.mjs first: ${SOURCES} or ${SETTINGS} is missing.`);
  process.exit(2);
}
const sources = JSON.parse(readFileSync(path.join(repo, SOURCES), 'utf8'));
const toPosix = file => file.split(path.sep).join('/');

/** The nearest directory above a file with a package.json: its workspace. */
function workspaceOf(file) {
  for (let dir = path.posix.dirname(file); dir !== '.' && dir !== ''; dir = path.posix.dirname(dir)) {
    if (existsSync(path.join(repo, dir, 'package.json'))) return dir;
  }
  return null;
}

/** How a workspace reports coverage, `{ runner: 'vitest' | 'node' }`, or `{ why }` it can't. */
function coverageRunner(dir) {
  const pkg = JSON.parse(readFileSync(path.join(repo, dir, 'package.json'), 'utf8'));
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const hasVitestConfig = VITEST_CONFIGS.some(name => existsSync(path.join(repo, dir, name)));
  if (deps['@vitest/coverage-v8'] && hasVitestConfig) return { runner: 'vitest' };
  const testSteps = (pkg.scripts?.test ?? '').split('&&').map(step => step.trim());
  if (testSteps.some(step => step.startsWith('node ') && step.includes('--test'))) return { runner: 'node' };
  return { why: deps['@vitest/coverage-v8'] ? 'no Vitest config' : 'no @vitest/coverage-v8 or node --test' };
}

/** A package's CLI as the workspace resolves it, run with node: no shell, no pnpm. */
function binOf(dir, name, bin) {
  const require = createRequire(path.join(repo, dir, 'package.json'));
  const pkgPath = require.resolve(`${name}/package.json`);
  return path.join(path.dirname(pkgPath), JSON.parse(readFileSync(pkgPath, 'utf8')).bin[bin]);
}

// What is left of the budget for one run, never 0 (no timeout at all).
const remaining = end => Math.max(1_000, end - Date.now());

// A literal path as a coverage.include glob: `[id]` or `(group)` folders
// would otherwise be read as patterns.
const globLiteral = file => file.replace(/[*?[\]{}()!+@]/g, String.raw`\$&`);

/** The test files in the folders of the changed files, workspace-relative. */
function testsBeside(dir, files) {
  const folders = new Set(files.map(file => path.posix.dirname(file)));
  return [...folders].flatMap(folder =>
    readdirSync(path.join(repo, dir, folder))
      .filter(name => /\.test\.[cm]?[jt]sx?$/.test(name))
      .map(name => path.posix.join(folder, name)),
  );
}

/**
 * Vitest with coverage of the changed files only: the given test files, or
 * without any the tests related to the changed files.
 */
function runVitest(dir, files, end, tests) {
  const args = [
    binOf(dir, 'vitest', 'vitest'),
    tests ? 'run' : 'related',
    ...(tests ? [] : ['--run']),
    '--passWithNoTests',
    '--reporter=dot',
    `--testTimeout=${TEST_TIMEOUT_MS}`,
    '--coverage.enabled=true',
    '--coverage.provider=v8',
    '--coverage.reporter=lcov',
    `--coverage.reportsDirectory=${REPORTS_DIR}`,
    '--coverage.reportOnFailure=true',
    ...files.map(file => `--coverage.include=${globLiteral(file)}`),
    ...(tests ?? files),
  ];
  return spawnSync(process.execPath, args, { cwd: path.join(repo, dir), stdio: 'inherit', timeout: remaining(end) });
}

/**
 * The whole node:test suite under node's coverage. A TypeScript workspace
 * first compiles its tests with tsconfig.test.json into that config's outDir,
 * as its own `test` script does (the CLI finds its templates relative to the
 * compiled files), plus source maps so the coverage lands on the .ts files.
 */
function runNodeTest(dir, end) {
  const cwd = path.join(repo, dir);
  const options = { cwd, stdio: 'inherit' };
  rmSync(path.join(cwd, REPORTS_DIR), { recursive: true, force: true });
  mkdirSync(path.join(cwd, REPORTS_DIR), { recursive: true });
  const tests = [];
  if (existsSync(path.join(cwd, 'tsconfig.test.json'))) {
    const tsc = binOf(dir, 'typescript', 'tsc');
    const tsconfig = ['-p', 'tsconfig.test.json'];
    const shown = spawnSync(process.execPath, [tsc, ...tsconfig, '--showConfig'], {
      ...options,
      stdio: 'pipe',
      encoding: 'utf8',
      timeout: remaining(end),
    });
    if (shown.error || shown.status !== 0) return shown;
    const outDir = JSON.parse(shown.stdout).compilerOptions?.outDir ?? '.';
    const built = spawnSync(process.execPath, [tsc, ...tsconfig, '--sourceMap'], { ...options, timeout: remaining(end) });
    if (built.error || built.status !== 0) return built;
    tests.push(`${toPosix(path.normalize(outDir))}/**/*.test.js`);
  }
  const args = [
    '--test',
    '--experimental-test-coverage',
    '--enable-source-maps',
    `--test-timeout=${TEST_TIMEOUT_MS}`,
    '--test-reporter=dot',
    '--test-reporter-destination=stdout',
    '--test-reporter=lcov',
    `--test-reporter-destination=${REPORTS_DIR}/lcov.info`,
    ...tests,
  ];
  return spawnSync(process.execPath, args, { ...options, timeout: remaining(end) });
}

/**
 * The lcov records of the changed files, their paths made repo-relative: both
 * runners write paths relative to the workspace, the scan resolves them from
 * the repo root. node's coverage also reports every other file the tests load.
 */
function changedRecords(lcov, dir, files) {
  const changed = new Set(files.map(file => path.posix.join(dir, file)));
  const kept = [];
  for (const record of lcov.split('end_of_record')) {
    const source = /^SF:(.+)$/m.exec(record);
    if (!source) continue;
    const file = toPosix(path.relative(repo, path.resolve(repo, dir, source[1].trim())));
    if (!changed.has(file)) continue;
    const line = `SF:${file}`;
    kept.push(`${record.trim().replace(source[0], () => line)}\nend_of_record\n`);
  }
  return kept.join('');
}

const byWorkspace = new Map();
const skipped = [];
for (const file of sources) {
  const dir = workspaceOf(file);
  const { runner, why } = dir ? coverageRunner(dir) : { why: 'not in a workspace' };
  if (why) {
    skipped.push(`${file} (${why})`);
    continue;
  }
  if (!byWorkspace.has(dir)) byWorkspace.set(dir, { runner, files: [] });
  byWorkspace.get(dir).files.push(path.posix.relative(dir, file));
}

mkdirSync(path.join(repo, LCOV_DIR), { recursive: true });
const deadline = Date.now() + BUDGET_MS;
const reports = [];
const notes = [];

/** Runs one suite and keeps its report, if it wrote one, for the scan. */
function collect(dir, files, { label, suffix, run }) {
  const lcovPath = path.join(repo, dir, REPORTS_DIR, 'lcov.info');
  // Never take an earlier run's report for this one's.
  rmSync(lcovPath, { force: true });
  console.log(`\n── ${dir}: ${label} ${files.length} changed file(s) ──`);
  const started = Date.now();
  const result = run();
  const what = `${dir}: ${label} changed files`;
  const took = `${Math.round((Date.now() - started) / 1000)}s`;
  if (result.error) notes.push(`${what}: ${result.error.code === 'ETIMEDOUT' ? 'timed out' : result.error.message} after ${took}`);
  else if (result.status !== 0) notes.push(`${what}: exited with ${result.status} after ${took} (failing tests?)`);
  else notes.push(`${what}: ${took}`);

  if (!existsSync(lcovPath)) {
    notes.push(`${what}: no coverage report`);
    return;
  }
  const report = `${LCOV_DIR}/${dir.replaceAll('/', '_')}${suffix}.info`;
  writeFileSync(path.join(repo, report), changedRecords(readFileSync(lcovPath, 'utf8'), dir, files));
  reports.push(report);
}

/** Runs `run` unless the budget is all but gone, which it notes. */
function withinBudget(dir, label, run) {
  if (deadline - Date.now() < 60_000) notes.push(`${dir}: ${label} skipped, the coverage budget is used up`);
  else run();
}

// The short runs of every workspace first, so that one whose wider run uses up
// the budget doesn't leave the next without any report.
for (const [dir, { runner, files }] of byWorkspace) {
  if (runner === 'node') {
    withinBudget(dir, 'node --test suite', () =>
      collect(dir, files, { label: 'node --test suite for', suffix: '', run: () => runNodeTest(dir, deadline) }),
    );
    continue;
  }
  const beside = testsBeside(dir, files);
  if (!beside.length) continue;
  withinBudget(dir, 'tests beside changed files', () =>
    collect(dir, files, { label: 'tests beside', suffix: '-beside', run: () => runVitest(dir, files, deadline, beside) }),
  );
}
for (const [dir, { runner, files }] of byWorkspace) {
  if (runner !== 'vitest') continue;
  withinBudget(dir, 'tests related to changed files', () =>
    collect(dir, files, { label: 'tests related to', suffix: '', run: () => runVitest(dir, files, deadline) }),
  );
}

if (reports.length) {
  appendFileSync(
    path.join(repo, SETTINGS),
    `sonar.javascript.lcov.reportPaths=\\\n  ${reports.join(',\\\n  ')}\n`,
  );
}

const summary = [
  `${reports.length} coverage report(s) for ${sources.length - skipped.length} of ${sources.length} changed source file(s).`,
  ...notes,
  ...skipped.map(file => `no coverage: ${file}`),
];
console.log(`\n${summary.join('\n')}`);
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    `### SonarQube coverage\n\n${summary[0]}\n${summary
      .slice(1)
      .map(line => `\n- ${line}`)
      .join('')}\n`,
  );
}
