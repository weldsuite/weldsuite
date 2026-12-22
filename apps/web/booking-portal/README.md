# booking-portal

WeldCalendar's public booking page, at `book.<domain>/<workspace>/<pageSlug>`:
someone without a WeldSuite account picks a day and a time on a booking page,
gives their details and gets a confirmation by email. The links in that email
open the same page to reschedule or cancel. TanStack Start on Node, Kubernetes
only, dev port 3037.

## Routes

| Path | What |
|---|---|
| `/` | For someone who arrives without a booking page's link |
| `/$workspace/$slug` | The booking page: times, details, confirmation. With `?booking=&token=&action=reschedule\|cancel`: that booking, to cancel or move |
| `/api/*` | The page's calls, passed on to the server's `/public/booking/*` (`lib/server/proxy.ts`): six routes, nothing else |
| `/healthz` | Liveness, served by `node/server.mjs` |

## How it works

The page reads the booking page (`GET /public/booking/pages/{workspace}/{slug}`)
and shows a month calendar in the booker's time zone (the browser's, changeable).
Days are greyed from the page's own rules (weekly hours, date overrides, minimum
notice, maximum advance); the times of a day come from `…/slots?date=`. The
details form creates the booking (`POST …/bookings`, sending `timezone` and
`locale`). A taken slot (409 `SLOT_TAKEN`) goes back to the times, reloaded.

`lib/flow.ts` is the state machine (pure, tested); `lib/use-booking-flow.ts`
runs its calls. Time zone arithmetic is `Intl` only (`lib/zone.ts`).

### Manage links

The email's link carries `booking`, `token` and `action`. The page reads them
once, removes them from the address bar (`history.replaceState`), keeps the
token in memory only and sends it as `Authorization: Bearer` on the booking's
calls (view, cancel, reschedule, and the slots call while moving). A reload
leaves manage mode: the booker uses the link in the email again.

A manage link opens from its booking, which comes with its own page
(`lib/load-page.ts`), so it keeps working after the page is renamed, switched
off or deleted. Such a booking can still be cancelled; it can be moved only
while its page takes bookings (`bookable`). Only a link that opens no booking
falls back to the page the address names.

## Environment

| Variable | |
|---|---|
| `BOOKING_PORTAL_BACKEND_URL` | Required. The server's base URL, for example `http://localhost:8080` |
| `BOOKING_PORTAL_PUBLIC_URL` | Optional. This portal's own origin; taken from `Host` and `X-Forwarded-Proto` when unset |
| `BOOKING_PORTAL_APP_URL` | Optional. The platform's origin (read and passed to the page; no screen uses it yet) |
| `PORT`, `HOST` | Optional. Default 3000 and `0.0.0.0` |

There is no secret.

## Security

Every response is `no-store`, `noindex`, unframed and sends
`Referrer-Policy: no-referrer`. The Content-Security-Policy carries a
per-response nonce (`node/security.mjs`, `src/router.tsx`) and the page connects
to its own origin only. `/api/*` forwards only the six booking routes, only the
headers the backend needs, caps request bodies and refuses writes from other
sites. The backend rate-limits per IP; the portal passes `X-Forwarded-For` on.

## Commands

```bash
BOOKING_PORTAL_BACKEND_URL=http://localhost:8080 pnpm --filter booking-portal dev   # port 3037
pnpm --filter booking-portal build
pnpm --filter booking-portal start:node   # after build
pnpm --filter booking-portal test
pnpm --filter booking-portal type-check
pnpm --filter booking-portal lint
```

## Languages

The language is the `locale` cookie's, else the first of the browser's
`Accept-Language` that WeldSuite speaks, else English. The copy is
`bookingPortal` in `@weldsuite/i18n`: English, Dutch, Spanish and French are
hand-kept (`packages/core/i18n/src/locales/<lang>/booking-portal.ts`), the other
languages are `lib/locales/<lang>.json`, written by `pnpm i18n:translate write`.
Never edit those by hand.
