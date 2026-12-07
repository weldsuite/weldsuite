import { describe, expect, it } from 'vitest';

import type { SecurityConfig } from '../types/config';
import { Logger } from './logger';
import { SecurityManager } from './security';

const WIDGET_ORIGIN = 'https://widget.example.com';

function securityManager(config: SecurityConfig = {}): SecurityManager {
  return new SecurityManager(
    { allowedOrigins: [WIDGET_ORIGIN], sanitizeInput: true, ...config },
    new Logger({ enabled: false })
  );
}

describe('SecurityManager.sanitizeMessageData', () => {
  it('HTML-escapes strings and keeps ordinary text', () => {
    const message = { type: 'weld:ready', payload: { text: 'Tom & Jerry <3', note: 'metadata: v2' } };

    expect(securityManager().sanitizeMessageData(message)).toEqual({
      type: 'weld:ready',
      payload: { text: 'Tom &amp; Jerry &lt;3', note: 'metadata: v2' },
    });
  });

  it('removes javascript:, vbscript: and data: URLs', () => {
    const message = {
      payload: {
        js: 'javascript:alert(1)',
        vb: 'vbscript:msgbox(1)',
        data: 'data:text/html,hi',
      },
    };

    expect(securityManager().sanitizeMessageData(message)).toEqual({
      payload: { js: 'alert(1)', vb: 'msgbox(1)', data: 'text/html,hi' },
    });
  });

  it('keeps removing event handlers until none is left', () => {
    const message = { payload: { text: 'oonx=nclick=alert(1)' } };

    expect(securityManager().sanitizeMessageData(message)).toEqual({
      payload: { text: 'alert(1)' },
    });
  });

  it('passes messages through when sanitizing is off', () => {
    const message = { payload: { text: 'javascript:alert(1)' } };

    expect(securityManager({ sanitizeInput: false }).sanitizeMessageData(message)).toBe(message);
  });
});

describe('SecurityManager.isValidIframeSource', () => {
  it('accepts an http(s) page on an allowed origin', () => {
    expect(securityManager().isValidIframeSource(`${WIDGET_ORIGIN}/widget?id=wgt_1`)).toBe(true);
  });

  it('refuses a page on another origin', () => {
    expect(securityManager().isValidIframeSource('https://evil.example.org/widget')).toBe(false);
  });

  // A wildcard origin also matches the "null" origin of these URLs, so the
  // scheme has to be checked on its own.
  it.each([
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'blob:https://widget.example.com/8c3a3f1e',
  ])('refuses %s, even when every origin is allowed', (src) => {
    expect(securityManager({ allowedOrigins: ['*'] }).isValidIframeSource(src)).toBe(false);
  });
});
