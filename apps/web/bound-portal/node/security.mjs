// The page's Content-Security-Policy, for node/server.mjs, which runs without
// the app's TypeScript (tests/security.test.ts tests this file).
//
// A script runs only when it carries this request's nonce (TanStack Start
// stamps it on its own scripts: server.mjs hands it over on the request), and
// what such a script loads is allowed ('strict-dynamic'). Styles come from the
// app's own stylesheet, plus the one nonced <style> that sets the workspace's
// brand colour (validated as #hex on the server, lib/brand.ts). There is no
// `unsafe-inline`, no third-party origin, and the page talks to its own origin
// alone. Images may come from any https address because the workspace's logo
// is one; nothing else loads from elsewhere.

import { randomBytes } from 'node:crypto'

/** A fresh nonce for one response. */
export function newNonce() {
  return randomBytes(16).toString('base64')
}

/** @param {string} nonce */
export function contentSecurityPolicy(nonce) {
  return [
    "default-src 'none'",
    `script-src 'nonce-${nonce}' 'strict-dynamic'`,
    `style-src 'self' 'nonce-${nonce}'`,
    "img-src 'self' data: https:",
    "font-src 'self'",
    "connect-src 'self'",
    "form-action 'self'",
    "base-uri 'none'",
    "object-src 'none'",
    "manifest-src 'none'",
    "frame-ancestors 'none'",
  ].join('; ')
}
