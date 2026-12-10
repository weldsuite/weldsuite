# forms-portal: WeldForms respondent page

Where people fill in a form (`forms.weldsuite.eu/f/<publicId>`; the old
`forms.weldsuite.org` host is an alias), and the page the embed SDK frames.
TanStack Start as a Node server in the Helm chart (FE-017). Tailwind v4 and
`@weldsuite/ui` for the chrome;
the form itself is `@weldsuite/forms-renderer`. No Clerk, no database, no
tenant secrets (ADR FORMS-002). Plan: `weldsuite-documentation/plans/weldforms.md`.

## Routes

| Route | |
|---|---|
| `/f/<publicId>` | the form, server rendered with its theme, Open Graph / Twitter tags, `frame-ancestors` from the form's allowed embed domains |
| `/f/<publicId>?embed=<mode>` | the embed view (`inline`, `popup`, `slider`, `popover`, `fullpage`): only the password line as footer, postMessage to the host page |
| `/f/<publicId>?<name>=<value>` | values for the hidden fields the form declares, and answers for questions named by their reference (text, number, date, yes/no and choice questions; `lib/client/environment.ts`); other names are dropped. `utm_*` and `?source=qr` are recorded |
| `/i/<publicId>.<token>` | a personal invitation link (`/f/<publicId>?invitation=<token>` is the same) |
| `/embed.js` | the embed SDK, bundled from `packages/sdk/forms-embed` by `vite-plugins/forms-embed.ts` |
| `/api/*` | what the page's JavaScript calls; forwarded to the backend's `/public/forms/*` with the key, IP and browser (`lib/server/proxy.ts`, an allowlist of routes) |

## How it talks to the backend

Server side only, over HTTP to the Rust backend's `/public/forms/*` at
`FORMS_PORTAL_BACKEND_URL` (`lib/server/runtime.ts`). Every call carries
`X-Forms-Portal-Key` (`FORMS_PORTAL_SECRET`), `X-Respondent-Ip`
(`X-Forwarded-For` counted from the right by `FORMS_PORTAL_TRUSTED_PROXIES`)
and the user agent. Session routes take the respondent's session as
`Authorization: Bearer`; the browser keeps it in memory and `localStorage` per
form (no cookies: embeds). The published form is cached in memory for 60
seconds.

## The respondent flow

- The first paint is the form. An anonymous form starts its session lazily (first
  progress, upload or submit), so visitors who only look cost nothing. A saved
  session (7 days) resumes when the form keeps partial responses, allows edits or
  limits one response per person; invitations and verified emails start theirs at once.
- Bot check: whichever the backend names. ALTCHA proof of work (solved in the
  browser against `GET /public/forms/altcha/challenge`), or Cloudflare
  Turnstile (`interaction-only`) where an install configures it. Tokens are
  single use: `lib/client/bot-check.ts`.
- Progress is saved debounced; the honeypot field `website` goes with the submit.
- Footer: "Never submit passwords through WeldForms", Report abuse, and the badge
  when the plan shows it.

## Embed protocol

`packages/sdk/forms-embed/src/protocol.ts` (shared types). The portal posts
`ready`, `height`, `submitted` (with the response id), `redirect` and `close`
(Escape in popup, slider and popover) to the parent window; the SDK checks origin
and window before acting. Change the SDK and the portal together.

## Texts

The portal speaks all 40 WeldSuite languages. English, Dutch, Spanish and French
are `packages/core/i18n/src/locales/{en,nl,es,fr}/forms-portal.ts`, kept by hand:
the page's own texts and `renderer`, the renderer's labels. The other languages
are `lib/locales/<locale>.json`, the English text with the translation memory
applied, written by `pnpm i18n:translate write` (never edit them by hand). The
server reads one the first time a reader asks for it and sends only that
dictionary with the page. Language: the form's `presentation.language`, then the
`locale` cookie, then Accept-Language, then English. A tag matches on its
language (`de-AT` is German, `nb-NO` is Norwegian).

## Running and deploying

With the backend running (`weldsuite serve` on port 8080, `rust/README.md`):

```bash
FORMS_PORTAL_BACKEND_URL=http://localhost:8080 pnpm --filter forms-portal dev   # http://localhost:3025/f/<publicId>
pnpm --filter forms-portal build       # Node server in dist/, `node node/server.mjs` (build:node, which the image runs, is the same)
```

Deployed as the image target `forms-portal` (`rust/Dockerfile`), Helm
`formsPortal`: `FORMS_PORTAL_BACKEND_URL`, `FORMS_PORTAL_SECRET` (the same
value as the backend's), `config.forms.portalUrl`.
