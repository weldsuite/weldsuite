/**
 * The platform loads no picture from a service that takes a person's email
 * address in its URL. Gravatar and services like it learn who a workspace's
 * contacts are from every page that shows them, and they are outside the EU,
 * which our Data Processing Agreement rules out (ADR OPS-026). A contact
 * without a picture of its own shows its initial instead.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const PLATFORM = join(__dirname, '..');
const ROOTS = ['app', 'components', 'contexts', 'hooks', 'lib', 'providers', 'src'];
const LOOKUP_HOSTS = /gravatar\.com|unavatar\.io|libravatar\.org|logo\.clearbit\.com/i;

function sources(dir: string, out: string[] = []): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules') sources(path, out);
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) {
      out.push(path);
    }
  }
  return out;
}

describe('pictures of people', () => {
  it('never come from a service that is sent their email address', () => {
    const offending = ROOTS.flatMap((root) => sources(join(PLATFORM, root)))
      .filter((file) => LOOKUP_HOSTS.test(readFileSync(file, 'utf8')))
      .map((file) => relative(PLATFORM, file).split(sep).join('/'))
      .sort();
    expect(offending).toEqual([]);
  });
});
