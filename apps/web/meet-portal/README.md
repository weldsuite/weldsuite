# meet-portal

WeldMeet's guest page, at `meet.<domain>/<workspace>/<joinCode>`: someone
without a WeldSuite account opens a meeting's invitation link, checks their
camera and microphone, gives their name and email, and joins the meeting as a
guest. The join code in the link is the only credential. TanStack Start on
Node, Kubernetes only, dev port 3036.

## Routes

| Path | What |
|---|---|
| `/` | For someone who arrives without a link: paste it here |
| `/$workspaceId/$joinCode` | The meeting: landing page, waiting, the room, the end |
| `/api/*` | The page's calls, passed on to the server's `/public/meet/*` (`lib/server/proxy.ts`) |
| `/ws/chat/meet_<meetingId>` | The meeting chat socket, tunnelled to the server by `node/server.mjs` |
| `/healthz` | Liveness, served by `node/server.mjs` |

## How a guest joins

`lib/join-state.ts` is the page's state machine. The page reads the meeting
(`GET /public/meet/meetings/{workspace}/{joinCode}`), then joins with the
guest's name and email (`POST …/join`). The answer is one of:

- `waiting`: no session yet (or the host must join first). The page asks again
  every five seconds while the guest waits with their camera on.
- `joined`: the room's token, the guest token for the chat and for leaving,
  and the video provider. The page starts RealtimeKit's client, or the LiveKit
  adapter of `@weldsuite/weldmeet-ui` (`lib/client/meeting-client.ts`). With a
  waiting room, the client keeps the guest there until someone lets them in
  or denies them.
- `removed` or `ended`.

Leaving posts `/public/meet/leave` (with `keepalive` when the tab closes).

## Environment

| Variable | |
|---|---|
| `MEET_PORTAL_BACKEND_URL` | Required. The server's base URL, for example `http://localhost:8080` |
| `MEET_PORTAL_PUBLIC_URL` | Optional. This portal's own origin; taken from `Host` and `X-Forwarded-Proto` when unset |
| `MEET_PORTAL_APP_URL` | Optional. The platform's origin, for "Sign in" (`/w/<workspace>/weldmeet/join/<code>`). Without it there is no sign-in link |
| `MEET_PORTAL_MEDIA_ORIGINS` | Optional. The video provider's origins, space separated (`wss://livekit.example.org`), for the page's `connect-src`. Unset, RealtimeKit's (`*.realtime.cloudflare.com`) |
| `PORT`, `HOST` | Optional. Default 3000 and `0.0.0.0` |

There is no secret.

## Security

Every response is `no-store`, `noindex`, unframed and sends
`Referrer-Policy: no-referrer`; a meeting's URL is never logged. The
Content-Security-Policy carries a per-response nonce (`node/security.mjs`):
`node/server.mjs` sets it on the request as `x-csp-nonce` and `src/router.tsx`
passes it to Start's `ssr.nonce`. The page may connect to its own origin and
the video provider's; the Permissions-Policy allows the camera, the microphone
and screen sharing for the page itself only. `/api/*` forwards only the guest
routes the page uses and refuses writes from other sites; the socket tunnel
takes only a meeting's chat socket, from the portal's own pages.

## Commands

```bash
pnpm --filter meet-portal dev          # port 3036
pnpm --filter meet-portal build
pnpm --filter meet-portal start:node   # after build
pnpm --filter meet-portal test
pnpm --filter meet-portal type-check
pnpm --filter meet-portal lint
```

## Languages

The portal speaks every language WeldSuite does. The language is the
`locale` cookie's, else the first of the browser's `Accept-Language` that
WeldSuite speaks, else English.

The copy is `meetPortal` in `@weldsuite/i18n`: English, Dutch, Spanish and
French are hand-kept modules (`packages/core/i18n/src/locales/<lang>/meet-portal.ts`),
the other languages `lib/locales/<lang>.json`, written from the translation
memory by `pnpm i18n:translate write`. Never edit those files by hand. The
meeting room's text (`room` for `@weldsuite/weldmeet-ui`, `ui` for
`@weldsuite/ui`) is part of it: `meetRoomText` (`@weldsuite/i18n/meet-room`)
takes it from the language's WeldMeet, WeldChat and common strings, so a guest
sees the words a member sees in a call. The server sends the page the one
dictionary it needs (`lib/page-data.ts`).
