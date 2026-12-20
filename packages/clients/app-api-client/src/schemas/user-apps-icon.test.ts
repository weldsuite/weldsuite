/**
 * A WeldApp's icon: a Lucide name, a logo URL, or (in `weldapp.json` only) an
 * image the app ships in its bundle. The same rules as `icon.rs` and
 * `schemas.rs` in `rust/crates/apps-domain`.
 */

import { describe, expect, it } from 'vitest';
import {
  createUserAppSchema,
  isUserAppBundleIconPath,
  userAppManifestIconSchema,
  userAppManifestSchema,
} from './user-apps';

const longPath = `${'assets/'.repeat(8)}icon.png`;

describe('isUserAppBundleIconPath', () => {
  it('takes a relative path to an image', () => {
    for (const path of ['icon.svg', 'assets/Icon-512.PNG', 'img/app.icon.webp', 'a_b/c.jpeg', ' icon.png ']) {
      expect(isUserAppBundleIconPath(path), path).toBe(true);
    }
  });

  it('refuses a name, an absolute or climbing path, or another kind of file', () => {
    for (const icon of [null, undefined, '', 'Dumbbell', 'icon', '/icon.svg', './icon.svg', '../icon.svg', 'a/../icon.svg', '.hidden.svg', 'icon.gif', 'a//icon.svg', `${'a'.repeat(252)}.svg`]) {
      expect(isUserAppBundleIconPath(icon), String(icon)).toBe(false);
    }
  });
});

describe('the manifest icon', () => {
  const manifest = (icon: string) => ({ code: 'weldcoach', name: 'WeldCoach', version: '1.0.0', icon });

  it('is a Lucide name, an image in the bundle or a logo URL', () => {
    for (const icon of ['Dumbbell', 'icon.svg', longPath, 'https://cdn.example.com/logo.png', '/logo.png']) {
      expect(userAppManifestSchema.safeParse(manifest(icon)).success, icon).toBe(true);
    }
  });

  it('is not empty, and a name stays short', () => {
    for (const icon of ['', '   ', 'x'.repeat(51)]) {
      const parsed = userAppManifestIconSchema.safeParse(icon);
      expect(parsed.success, icon).toBe(false);
      expect(parsed.error?.issues[0]?.message).toContain('an image in the bundle');
    }
  });

  it('is only a bundle image in the manifest: creating an app takes a name or a URL', () => {
    const create = (icon: string) => createUserAppSchema.safeParse({ code: 'weldcoach', name: 'WeldCoach', icon });
    expect(create(longPath).success).toBe(false);
    expect(create('Dumbbell').success).toBe(true);
  });
});
