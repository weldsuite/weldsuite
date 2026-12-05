#!/usr/bin/env node
/**
 * The notes of a Rust backend release (rust-release.yml): the pull requests
 * merged into main since the previous release that touched rust/ (the
 * backend, its migrations and the Helm chart), by kind, then how to upgrade
 * and how to verify the release.
 *
 *   node .github/scripts/release-notes.mjs --version 1.4.0 --commit <sha> \
 *     [--previous weldsuite-v1.3.0] [--repo weldsuite/weldsuite] [--archs "amd64 arm64"]
 *
 * Reads the history of the checkout it runs in (it needs the full history:
 * actions/checkout with fetch-depth 0). A pull request is a merge commit
 * ("Merge pull request #N from …", its title on the next line) or a squash
 * ("Title (#N)") on main's first-parent line. Prints Markdown. Plain Node.
 */

import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

import { parseVersion } from './release-channels.mjs';

/** Paths a pull request must touch to be listed. */
const PATHS = ['rust/'];
/** Past this many pull requests the list stops. */
const LIMIT = 500;
/** How many minor versions one upgrade may skip (rust/bins/weldsuite/src/install_state.rs). */
const MAX_MINOR_STEPS = 2;

const git = (args) =>
  execFileSync('git', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });

/** A commit's pull request: { number, title }, or null. */
export function pullRequestOf(subject, body) {
  const merge = /^Merge pull request #(\d+) from \S+/.exec(subject);
  if (merge) {
    const title = body.split('\n').map((line) => line.trim()).find(Boolean) ?? subject;
    return { number: Number(merge[1]), title };
  }
  const squash = /^(.*\S)\s+\(#(\d+)\)$/.exec(subject);
  return squash ? { number: Number(squash[2]), title: squash[1] } : null;
}

/** Features, fixes or other, from a conventional-commit title. */
export function kindOf(title) {
  if (/^feat(\(|!|:)/i.test(title)) return 'Features';
  if (/^fix(\(|!|:)/i.test(title)) return 'Fixes';
  return 'Other changes';
}

/** The releases this one upgrades from without `--allow-skip`. */
export function upgradePath(version) {
  const [major, minor] = parseVersion(version);
  if (minor >= MAX_MINOR_STEPS) return `${major}.${minor - MAX_MINOR_STEPS}.0`;
  // Into a new major: X.0 and X.1 count one and two steps past the last minor of the one before.
  return major > 0 && minor < MAX_MINOR_STEPS ? `the last ${major - 1}.x release` : `${major}.0.0`;
}

function pullRequests(previous, commit) {
  const range = previous ? `${previous}..${commit}` : commit;
  const log = git(['log', '--first-parent', '--format=%H%x1f%s%x1f%b%x1e', range]);
  const found = [];
  for (const record of log.split('\x1e')) {
    const [sha, subject, body] = record.replace(/^\n/, '').split('\x1f');
    if (!sha || !subject) continue;
    const pr = pullRequestOf(subject, body ?? '');
    if (!pr) continue;
    let touched = true;
    try {
      git(['diff', '--quiet', `${sha}^1`, sha, '--', ...PATHS]);
      touched = false;
    } catch {
      // exit 1: it changed one of the paths (or has no parent: count it)
    }
    if (touched) found.push(pr);
  }
  return found;
}

export function renderNotes({ version, commit, previous, repo, archs, prs }) {
  const lines = [];
  const since = previous ? previous.replace(/^weldsuite-v/, '') : null;
  lines.push(`WeldSuite ${version}: the Rust backend, its images and its Helm chart, built from ${commit.slice(0, 12)}.`);
  lines.push('');
  lines.push('## Install or upgrade');
  lines.push('');
  lines.push('```bash');
  lines.push(`helm upgrade --install weldsuite oci://ghcr.io/weldsuite/releases/weldsuite --version ${version} -f values.yaml`);
  lines.push('```');
  lines.push('');
  lines.push(
    `Upgrades from ${upgradePath(version)} or newer. \`weldsuite migrate\` (the chart's migration Job) refuses a release more than ${MAX_MINOR_STEPS} minor versions ahead of the one an install runs: upgrade through the releases in between, or set \`migrations.args: ["--allow-skip"]\` when these notes say the jump is safe.`,
  );
  lines.push('');
  lines.push(`Images (${archs.split(/\s+/).map((arch) => `linux/${arch}`).join(', ')}), each \`ghcr.io/weldsuite/<image>:${version}\`, the same digests as the main build \`sha-${commit.slice(0, 12)}\`.`);
  lines.push('');
  lines.push('## Changes');
  lines.push('');
  if (prs.length === 0) {
    lines.push(since ? `No pull request touched \`rust/\` since ${since}.` : 'The first release.');
  } else {
    lines.push(`Pull requests merged since ${since ?? 'the start'} that touched \`rust/\` (the backend, its migrations, the chart):`);
    for (const kind of ['Features', 'Fixes', 'Other changes']) {
      const group = prs.slice(0, LIMIT).filter((pr) => kindOf(pr.title) === kind);
      if (group.length === 0) continue;
      lines.push('');
      lines.push(`### ${kind}`);
      lines.push('');
      for (const pr of group) lines.push(`- ${pr.title} (${repo}#${pr.number})`);
    }
    if (prs.length > LIMIT) {
      lines.push('');
      lines.push(`And ${prs.length - LIMIT} more: \`git log --first-parent ${previous}..weldsuite-v${version} -- rust/\`.`);
    }
  }
  lines.push('');
  lines.push('## Verify');
  lines.push('');
  lines.push('Every image and the chart are signed with cosign, keyless, by this repository\'s release workflow:');
  lines.push('');
  lines.push('```bash');
  lines.push(`cosign verify ghcr.io/weldsuite/weldsuite:${version} \\`);
  lines.push(`  --certificate-identity https://github.com/${repo}/.github/workflows/rust-release.yml@refs/heads/main \\`);
  lines.push('  --certificate-oidc-issuer https://token.actions.githubusercontent.com');
  lines.push(`gh attestation verify oci://ghcr.io/weldsuite/weldsuite:${version} --repo ${repo}`);
  lines.push('```');
  lines.push('');
  lines.push('Each platform\'s image carries an SPDX SBOM as a signed attestation; `sbom.tar.gz` below has them all. `channels.json` names the current stable and LTS releases.');
  return `${lines.join('\n')}\n`;
}

function flag(name) {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const version = flag('--version');
  const commit = flag('--commit');
  if (!parseVersion(version) || !/^[0-9a-f]{40}$/.test(commit ?? '')) {
    console.error('usage: release-notes.mjs --version X.Y.Z --commit <40-character sha> [--previous <tag>] [--repo owner/name] [--archs "amd64 arm64"]');
    process.exit(2);
  }
  const previous = flag('--previous') || null;
  process.stdout.write(
    renderNotes({
      version,
      commit,
      previous,
      repo: flag('--repo') ?? 'weldsuite/weldsuite',
      archs: flag('--archs') ?? 'amd64 arm64',
      prs: pullRequests(previous, commit),
    }),
  );
}
