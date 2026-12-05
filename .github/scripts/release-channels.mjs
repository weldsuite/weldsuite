#!/usr/bin/env node
/**
 * The release channels of the Rust backend (rust-release.yml, Self-hosted
 * 1.0 A5): which release a self-hosted install should run, and until when
 * it gets fixes.
 *
 *   latest  the newest release
 *   stable  a release chosen each month; fixes for STABLE_MONTHS (1) after it
 *           became stable, by when the next one is chosen
 *   lts     a release chosen once a year; fixes for LTS_MONTHS (12)
 *
 * A fix release on a channel's own line (the same X.Y) keeps the line's
 * end-of-fix date; a new line starts a new one.
 *
 *   node .github/scripts/release-channels.mjs --version 1.4.0 --today 2026-12-05 \
 *     [--stable] [--lts] [--previous channels.json] [--stable-months 1] [--lts-months 12]
 *
 * Prints the new channels.json. Plain Node, no install.
 */

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** [major, minor, patch], or null for anything but X.Y.Z. */
export function parseVersion(text) {
  const match = VERSION.exec(text ?? '');
  return match ? match.slice(1, 4).map(Number) : null;
}

export function compareVersions(a, b) {
  const [x, y] = [parseVersion(a), parseVersion(b)];
  for (let i = 0; i < 3; i += 1) {
    if (x[i] !== y[i]) return x[i] - y[i];
  }
  return 0;
}

const sameLine = (a, b) => {
  const [x, y] = [parseVersion(a), parseVersion(b)];
  return x !== null && y !== null && x[0] === y[0] && x[1] === y[1];
};

/** `day` (YYYY-MM-DD) plus `months`, on the month's last day when it is shorter. */
export function addMonths(day, months) {
  const [year, month, date] = day.split('-').map(Number);
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(date, last));
  return target.toISOString().slice(0, 10);
}

/**
 * The channels after releasing `version` on `today`, from the `previous`
 * channels (an object, possibly empty).
 */
export function nextChannels(previous, { version, today, stable, lts, stableMonths = 1, ltsMonths = 12 }) {
  if (!parseVersion(version)) throw new Error(`version must be X.Y.Z, got ${version}`);
  if (!DAY.test(today)) throw new Error(`today must be YYYY-MM-DD, got ${today}`);
  const channels = {
    schema: 1,
    updatedAt: today,
    latest: previous?.latest ?? null,
    stable: previous?.stable ?? null,
    lts: previous?.lts ?? null,
  };
  if (!channels.latest || !parseVersion(channels.latest.version) || compareVersions(version, channels.latest.version) > 0) {
    channels.latest = { version, releasedAt: today };
  }
  const move = (current, months) =>
    current && sameLine(current.version, version)
      ? { ...current, version }
      : { version, since: today, fixesUntil: addMonths(today, months) };
  if (stable) channels.stable = move(channels.stable, stableMonths);
  if (lts) channels.lts = move(channels.lts, ltsMonths);
  return channels;
}

function flag(name) {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const previousFile = flag('--previous');
  const previous = previousFile ? JSON.parse(readFileSync(previousFile, 'utf8')) : {};
  const channels = nextChannels(previous, {
    version: flag('--version'),
    today: flag('--today') ?? new Date().toISOString().slice(0, 10),
    stable: process.argv.includes('--stable'),
    lts: process.argv.includes('--lts'),
    stableMonths: Number(flag('--stable-months') ?? 1),
    ltsMonths: Number(flag('--lts-months') ?? 12),
  });
  process.stdout.write(`${JSON.stringify(channels, null, 2)}\n`);
}
