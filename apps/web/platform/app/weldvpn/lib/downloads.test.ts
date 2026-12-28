import { describe, expect, it } from 'vitest';
import { startCommand, thisSystem } from './downloads';

describe('getting WeldVPN', () => {
  it('offers the system this page is open on', () => {
    expect(thisSystem('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toBe('mac');
    expect(thisSystem('Mozilla/5.0 (X11; Linux x86_64)')).toBe('linux');
    expect(thisSystem('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('windows');
  });

  it('downloads the file the release holds for the system', () => {
    expect(startCommand('mac')).toContain('/releases/download/weldvpn/weldvpn-darwin-$(uname -m');
    expect(startCommand('linux')).toContain('/releases/download/weldvpn/weldvpn-linux-$(uname -m');
  });
});
