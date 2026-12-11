# bound-portal

WeldBound's pages for the people who receive a workspace's email campaigns, on
the install's link domain (`BOUND_LINK_DOMAIN`, for example
`links.example.eu`): unsubscribe, the email preferences and the double opt-in
confirmation. The token in the link is the only credential. TanStack Start on
Node, Kubernetes only, dev port 3034.

## Routes

| Path | What |
|---|---|
| `/unsubscribe/$token` | Unsubscribe from the email's topic or from everything, with an optional reason |
| `/preferences/$token` | A switch per topic, saved together |
| `/confirm/$token` | Confirms a double opt-in from the browser once the page has loaded (a link scanner that does not run scripts confirms nothing); a button without JavaScript |
| `/public/bound/*` | Passed through to the backend by `node/server.mjs`: clicks, opens, one-click unsubscribe, web view, images, signup |
| `/robots.txt` | Disallows everything |
| `/healthz` | Liveness, served by `node/server.mjs` |
| anything else | A neutral 404, nobody's brand on it |

The forms post the plain HTML way to their own page, which calls the backend
and answers 303 back with the result (`?done=`, `?saved=`, `?status=`,
`?error=`), so they work without JavaScript and a reload never posts twice.

## Backend

The portal calls the WeldSuite server's unauthenticated
`/public/bound/pages/*` routes (contract in `lib/contract.ts`, calls in
`lib/server/backend.ts`) from the server, passing the reader's
`X-Forwarded-For`, `User-Agent` and `Accept-Language` on. The browser never
sees the backend's address.

## Environment

| Variable | |
|---|---|
| `BOUND_PORTAL_BACKEND_URL` | Required. The server's base URL, for example `http://localhost:8080` |
| `PORT`, `HOST` | Optional. Default 3000 and `0.0.0.0` |

There is no secret.

## Language and brand

The portal speaks all 40 WeldSuite languages. English, Dutch, Spanish and
French are `boundPortal` in `@weldsuite/i18n`, kept by hand. The other
languages are `lib/locales/<locale>.json`, the English text with the
translation memory applied, written by `pnpm i18n:translate write` (never edit
them by hand); the server reads one the first time a reader asks for it. The
server picks the language (the workspace's `locale`, else `Accept-Language`,
else English; `de-AT` is German, `nb-NO` Norwegian) and sends only that
dictionary with the page. The workspace's colour
is checked as a hex colour and set as the page's primary colour in a `<style>`
carrying the response's CSP nonce; its logo loads only over https or from this
origin.

## Security

The token is never logged and never in a query string. Every response is
`no-store`, `noindex`, unframed and sends `Referrer-Policy: no-referrer`. Writes
need `Sec-Fetch-Site: same-origin` (or the request's own `Origin`). The
Content-Security-Policy carries a per-response nonce (`node/security.mjs`):
`node/server.mjs` sets it on the request as `x-csp-nonce` (replacing any value
the client sent) and `src/router.tsx` passes it to Start's `ssr.nonce`. When
you change either side, check the built HTML still has a nonce on every
`<script>`, modulepreload `<link>` and `<style>`.

## Commands

```bash
pnpm --filter bound-portal dev          # port 3034; /public/bound/* goes to BOUND_PORTAL_BACKEND_URL (default http://localhost:8080)
pnpm --filter bound-portal build
pnpm --filter bound-portal start:node   # after build
pnpm --filter bound-portal test
pnpm --filter bound-portal type-check
pnpm --filter bound-portal lint
```
