// The page's Content-Security-Policy and Permissions-Policy, and the client
// address passed to the backend, for node/server.mjs, which runs without the
// app's TypeScript (tests/security.test.ts tests this file).
//
// A script runs only when it carries this request's nonce (TanStack Start
// stamps it on its own scripts: server.mjs hands it over as the request's
// context), and what such a script loads is allowed ('strict-dynamic'). The
// page talks to its own origin alone (the /api/* proxy); nothing is framed,
// no media is played, and no permission is asked of the browser.

import { randomBytes } from 'node:crypto'

/**
 * The X-Forwarded-For passed on to the backend: the ingress's list as it
 * came, else this connection's peer. Nothing is appended. The backend takes
 * the booker's address from the end of the list (TRUSTED_PROXIES), so a hop
 * added here would make every booker the ingress pod, sharing one rate limit.
 *
 * @param {string | string[] | undefined} header
 * @param {string | undefined} peer
 * @returns {string}
 */
export function forwardedFor(header, peer) {
  const list = Array.isArray(header) ? header.join(', ') : header
  return list || peer || ''
}

/** A fresh nonce for one response. */
export function newNonce() {
  return randomBytes(16).toString('base64')
}

/**
 * @param {string} nonce
 */
export function contentSecurityPolicy(nonce) {
  return [
    "default-src 'none'",
    `script-src 'nonce-${nonce}' 'strict-dynamic'`,
    // Inline styles: the page sets a booking page's accent colour on elements.
    "style-src 'self' 'unsafe-inline'",
    // A workspace's logo comes from wherever the workspace keeps it.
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

/** Nothing the browser can be asked for, for the page itself or a frame. */
export const PERMISSIONS_POLICY =
  'camera=(), microphone=(), display-capture=(), geolocation=(), payment=(), usb=(), interest-cohort=()'
