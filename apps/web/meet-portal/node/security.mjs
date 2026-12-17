// The page's Content-Security-Policy and Permissions-Policy, for
// node/server.mjs, which runs without the app's TypeScript
// (tests/security.test.ts tests this file).
//
// A script runs only when it carries this request's nonce (TanStack Start
// stamps it on its own scripts: server.mjs hands it over as the request's
// context), and what such a script loads is allowed ('strict-dynamic'). The
// page talks to its own origin (the /api/* proxy and the meeting chat socket,
// which server.mjs tunnels) and to the video provider: the LiveKit server the
// install runs (MEET_PORTAL_MEDIA_ORIGINS), or Cloudflare RealtimeKit when no
// origin is configured. The audio and video themselves go over WebRTC, which
// connect-src does not govern.
//
// Styles allow 'unsafe-inline': the meeting room (@weldsuite/weldmeet-ui, its
// popovers and its toasts) positions and colours elements with inline styles
// and inserts its toasts' stylesheet at run time. Scripts stay nonce-only.

import { randomBytes } from 'node:crypto'

/** Where RealtimeKit's client connects (its API and its signalling), when the install names no media origin. */
export const REALTIMEKIT_ORIGINS = ['https://*.realtime.cloudflare.com', 'wss://*.realtime.cloudflare.com']

const SCHEMES = new Set(['https:', 'wss:', 'http:', 'ws:'])
/** The other half of a scheme pair: a LiveKit client calls its server over HTTPS and WebSocket both. */
const TWIN = { 'https:': 'wss:', 'wss:': 'https:', 'http:': 'ws:', 'ws:': 'http:' }

/** The one WebSocket server.mjs tunnels to the backend: a meeting's chat (`/ws/chat/meet_<meetingId>?guestUserId=…&guestName=…`). */
export const CHAT_SOCKET = /^\/ws\/chat\/meet_[A-Za-z0-9_-]{1,64}(\?|$)/

/**
 * The X-Forwarded-For passed on to the backend: the ingress's list as it
 * came, else this connection's peer. Nothing is appended. The backend takes
 * the guest's address from the end of the list (TRUSTED_PROXIES), so a hop
 * added here would make every guest the ingress pod, sharing one rate limit.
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
 * The origins of MEET_PORTAL_MEDIA_ORIGINS (space or comma separated URLs,
 * e.g. `wss://livekit.example.org`), each with its HTTPS or WebSocket twin.
 * Anything that is not an http(s) or ws(s) URL is left out. Without one,
 * RealtimeKit's origins.
 *
 * @param {string | undefined} value
 * @returns {string[]}
 */
export function mediaOrigins(value) {
  const origins = new Set()
  for (const entry of (value ?? '').split(/[\s,]+/)) {
    if (!entry) continue
    let url
    try {
      url = new URL(entry)
    } catch {
      continue
    }
    if (!SCHEMES.has(url.protocol) || url.username || url.password) continue
    origins.add(`${url.protocol}//${url.host}`)
    origins.add(`${TWIN[url.protocol]}//${url.host}`)
  }
  return origins.size > 0 ? [...origins] : [...REALTIMEKIT_ORIGINS]
}

/**
 * @param {string} nonce
 * @param {readonly string[]} media the video provider's origins (`mediaOrigins`)
 */
export function contentSecurityPolicy(nonce, media) {
  return [
    "default-src 'none'",
    `script-src 'nonce-${nonce}' 'strict-dynamic'`,
    "style-src 'self' 'unsafe-inline'",
    // Avatars come from wherever the workspace keeps them; camera frames are blobs.
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob:",
    "font-src 'self'",
    ["connect-src 'self'", ...media].join(' '),
    "worker-src 'self' blob:",
    "form-action 'self'",
    "base-uri 'none'",
    "object-src 'none'",
    "manifest-src 'none'",
    "frame-ancestors 'none'",
  ].join('; ')
}

/** The camera, the microphone and screen sharing for this page itself, nothing for a frame, nothing else. */
export const PERMISSIONS_POLICY =
  'camera=(self), microphone=(self), display-capture=(self), fullscreen=(self), autoplay=(self), geolocation=(), payment=(), usb=(), interest-cohort=()'
