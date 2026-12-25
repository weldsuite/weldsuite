import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { iconFile } from './icons';

const resources = path.resolve(import.meta.dirname, '../../resources');

describe('iconFile', () => {
  it('uses the black template only in the macOS menu bar', () => {
    expect(iconFile('tray', 'darwin')).toBe('trayTemplate.png');
    for (const platform of ['win32', 'linux'] as const) {
      expect(iconFile('tray', platform)).not.toContain('Template');
      expect(iconFile('window', platform)).not.toContain('Template');
    }
    expect(iconFile('window', 'darwin')).not.toContain('Template');
  });

  it('names files that ship with the app', () => {
    for (const platform of ['darwin', 'win32', 'linux'] as const) {
      for (const use of ['window', 'tray'] as const) {
        expect(existsSync(path.join(resources, iconFile(use, platform)))).toBe(true);
      }
    }
  });
});
