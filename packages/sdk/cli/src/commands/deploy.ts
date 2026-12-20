import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { ApiError, apiRequest, CliError, loadConfig, resolveAppId, type CliConfig } from '../api.js';
import { flagBool, flagString, type ParsedArgs } from '../args.js';
import { defaultExternalApiUrl } from '../env.js';
import { gitDeployAudience, githubOidcAvailable, githubOidcToken } from '../github-oidc.js';
import { bold, cyan, dim, info, success } from '../log.js';
import { isBundleIconPath, loadManifest, MAX_BUNDLE_ICON_BYTES, type Manifest } from '../manifest.js';

export const help = `${bold('weld app deploy')} — build and upload a new version

Validates weldapp.json, runs the project build, collects the bundle and
uploads it as a new version (POST /v1/user-apps/:id/versions) together with
the manifest. The version number comes from weldapp.json's "version".

Options:
  --dir <dir>            Bundle directory to upload (default: dist)
  --changelog <text>     Changelog entry for this version
  --skip-build           Upload the existing bundle without rebuilding
  --github               Deploy with the GitHub Actions run's OIDC token
                         (POST /v1/user-apps/git-deploys/:code). The default in
                         a GitHub Actions job with id-token: write and no
                         WELD_API_KEY.

Requires weld login or WELD_API_KEY, or, in GitHub Actions, a repository
connected to the app in WeldSuite (Apps → Manage → the app → Deploy from
GitHub). The app must exist — run ${cyan('weld app create')} first. From
GitHub, a version already in use gets the commit appended (1.2.0+0a1b2c3).
`;

const MIME_TYPES: Record<string, string> = {
  '.css': 'text/css',
  '.html': 'text/html',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.map': 'application/json',
  '.mjs': 'text/javascript',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

export function mimeType(path: string): string {
  const dot = path.lastIndexOf('.');
  const extension = dot === -1 ? '' : path.slice(dot).toLowerCase();
  return MIME_TYPES[extension] ?? 'application/octet-stream';
}

/** Pick the package runner matching the project's lockfile. */
export function detectRunner(cwd: string): string {
  if (existsSync(join(cwd, 'pnpm-lock.yaml'))) {
    return 'pnpm';
  }
  if (existsSync(join(cwd, 'yarn.lock'))) {
    return 'yarn';
  }
  return 'npm';
}

export function runBuild(runner: string, cwd: string): Promise<void> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(runner, ['run', 'build'], {
      cwd,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });
    child.on('error', (cause) => {
      rejectPromise(new CliError(`Failed to start "${runner} run build": ${cause.message}`));
    });
    child.on('exit', (exitCode) => {
      if (exitCode === 0) {
        resolvePromise();
      } else {
        rejectPromise(new CliError(`"${runner} run build" exited with code ${exitCode ?? 'unknown'}.`));
      }
    });
  });
}

export interface BundleFile {
  /** Bundle-relative path with forward slashes — becomes the uploaded file name. */
  path: string;
  bytes: Buffer;
}

export async function collectFiles(root: string, dir = root): Promise<BundleFile[]> {
  const files: BundleFile[] = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectFiles(root, fullPath)));
    } else if (entry.isFile()) {
      files.push({
        path: relative(root, fullPath).replaceAll('\\', '/'),
        bytes: await readFile(fullPath),
      });
    }
  }
  return files;
}

/**
 * Why the icon `weldapp.json` names in the bundle can't ship, if it can't:
 * it isn't in the build output, or it is too large. The server checks the
 * same, and that the file is the image its extension says.
 */
export function bundleIconProblem(manifest: Pick<Manifest, 'icon'>, files: BundleFile[]): string | null {
  const icon = manifest.icon?.trim();
  if (!icon || !isBundleIconPath(icon)) return null;
  const file = files.find((candidate) => candidate.path === icon);
  if (!file) {
    return `weldapp.json names icon "${icon}", but the build output has no such file. Put it where your build copies it (public/${icon} in a Vite app).`;
  }
  if (file.bytes.byteLength > MAX_BUNDLE_ICON_BYTES) {
    return `Icon "${icon}" is ${formatBytes(file.bytes.byteLength)}; an app icon may be at most ${formatBytes(MAX_BUNDLE_ICON_BYTES)}.`;
  }
  return null;
}

export function formatBytes(total: number): string {
  if (total < 1024) {
    return `${total} B`;
  }
  if (total < 1024 * 1024) {
    return `${(total / 1024).toFixed(1)} KB`;
  }
  return `${(total / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Deploy with the run's OIDC token: `--github`, or a GitHub Actions job that
 * may ask for one and has no WELD_API_KEY.
 */
export function deploysFromGithub(args: ParsedArgs, env: Record<string, string | undefined> = process.env): boolean {
  return flagBool(args.flags, 'github') || (!env.WELD_API_KEY && githubOidcAvailable(env));
}

/** Where the bundle goes, and with which credential. */
async function target(args: ParsedArgs, code: string): Promise<{ config: CliConfig; path: string; github: boolean }> {
  if (deploysFromGithub(args)) {
    const apiUrl = defaultExternalApiUrl();
    const token = await githubOidcToken(await gitDeployAudience(apiUrl));
    return {
      config: { apiKey: token, apiUrl, fromEnv: true },
      path: `/v1/user-apps/git-deploys/${encodeURIComponent(code)}`,
      github: true,
    };
  }
  const config = loadConfig();
  const appId = await resolveAppId(config, code);
  return { config, path: `/v1/user-apps/${encodeURIComponent(appId)}/versions`, github: false };
}

/**
 * The files to upload from `bundleDir`, after the checks that need no API:
 * the folder exists and has files, and holds the icon image the manifest names.
 */
export async function readBundle(bundleDir: string, manifest: Pick<Manifest, 'icon'>): Promise<BundleFile[]> {
  try {
    const stats = await stat(bundleDir);
    if (!stats.isDirectory()) {
      throw new Error('not a directory');
    }
  } catch {
    throw new CliError(`Bundle directory ${bundleDir} does not exist — did the build produce a dist/ folder?`);
  }

  const files = await collectFiles(bundleDir);
  if (files.length === 0) {
    throw new CliError(`Bundle directory ${bundleDir} is empty — nothing to upload.`);
  }
  const iconProblem = bundleIconProblem(manifest, files);
  if (iconProblem) {
    throw new CliError(iconProblem);
  }
  return files;
}

export async function run(args: ParsedArgs): Promise<void> {
  const cwd = process.cwd();
  const manifest = await loadManifest(cwd);
  const { config, path, github } = await target(args, manifest.code);

  if (!flagBool(args.flags, 'skip-build')) {
    const runner = detectRunner(cwd);
    const buildCommand = `${runner} run build`;
    info(`Building with ${cyan(buildCommand)} …`);
    await runBuild(runner, cwd);
  }

  const bundleDir = resolve(cwd, flagString(args.flags, 'dir') ?? 'dist');
  const files = await readBundle(bundleDir, manifest);
  const totalBytes = files.reduce((sum, file) => sum + file.bytes.byteLength, 0);
  info(`Uploading ${bold(String(files.length))} files (${formatBytes(totalBytes)}) as version ${bold(manifest.version)} …`);

  const form = new FormData();
  form.append('manifest', JSON.stringify(manifest));
  const changelog = flagString(args.flags, 'changelog');
  if (changelog) {
    form.append('changelog', changelog);
  }
  for (const file of files) {
    // File name = bundle-relative path, so the server can reconstruct the tree.
    form.append('files', new Blob([new Uint8Array(file.bytes)], { type: mimeType(file.path) }), file.path);
  }

  let version: { version?: string; status?: string } | undefined;
  try {
    version = await apiRequest<{ version?: string; status?: string } | undefined>(config, 'POST', path, { form });
  } catch (error) {
    if (github && error instanceof ApiError && (error.status === 401 || error.status === 403)) {
      throw new ApiError(
        `${error.message}\nConnect this repository, branch and workflow to the app in WeldSuite: Apps → Manage → ${manifest.name} → Deploy from GitHub.`,
        error.code,
        error.status,
      );
    }
    throw error;
  }

  success(
    `Deployed ${bold(manifest.name)} ${bold(version?.version ?? manifest.version)}` +
      (version?.status ? ` — status: ${version.status}` : ''),
  );
  info(dim(`${files.length} files, ${formatBytes(totalBytes)} total`));
}
