# @weldsuite/panel-sdk

The SDK for WeldPanel, WeldSuite's product analytics. In the browser:
pageviews (including single-page-app navigation), page leaves with scroll
depth, clicks and form submits, your own custom events, identified users and
their profiles, super properties, first-touch attribution, groups (companies,
accounts), Core Web Vitals, frustration signals (rage clicks, dead clicks,
quick backs, excessive scrolling, JavaScript errors) and, with a separate
plugin, session recordings. On your server: events, profiles, group profiles
and historical imports with a secret key. Cookieless until the visitor
consents. The browser script is just under 10 KB gzipped; the web vitals
plugin (under 1 KB) is loaded after it, and the recording plugin, about 25 KB,
only for sessions that are recorded. For React Native apps there is
`@weldsuite/panel-react-native`. MIT licensed.

## Install

### Script snippet

Paste this before `</head>`, with your project token from WeldPanel →
Settings → Install:

```html
<script>
!function(w,p,s){p=w.weldpanel=w.weldpanel||{q:[]};if(!p.q)return;s=function(n){return function(){p.q.push([n,[].slice.call(arguments)])}};p.track=s("track");p.identify=s("identify");p.reset=s("reset");p.optOut=s("optOut");p.optIn=s("optIn");p.flush=s("flush");p.register=s("register");p.registerOnce=s("registerOnce");p.unregister=s("unregister");p.group=s("group");p.resetGroups=s("resetGroups");p.consent={grant:s("consent.grant"),revoke:s("consent.revoke")};p.people={set:s("people.set"),set_once:s("people.set_once"),unset:s("people.unset"),increment:s("people.increment")};p.groups={set:s("groups.set"),set_once:s("groups.set_once"),unset:s("groups.unset")}}(window);
</script>
<script async src="https://app.weldsuite.eu/s.js" data-project="wpk_…"></script>
```

The first script is a stub: it defines `window.weldpanel` straight away and
queues every call (`weldpanel.q`, as `[method, args]`) until the real script
has loaded, which then replays them. So your cookie banner can call
`weldpanel.consent.grant()`, and your app `weldpanel.identify(…)`, before the
SDK has arrived, and nothing is lost. Consent, opt-out, `identify()` and
`reset()` calls from the queue are applied before the first pageview, in the
order they were made; `track()` and `people.*` calls follow it. The stub is
optional: without it, call `window.weldpanel` only after the script has loaded.

The SDK reads the token from `data-project` and talks to where it was loaded
from (the origin, plus the path for `…/wp/s.js` behind a proxy, see "Your own
domain"). `data-api-host="https://example.com/wp"` sends events somewhere
else than the script came from. `data-web-vitals="false"` turns web vitals off.
Add `data-debug` to the tag to see in the console why an event, property or
call was dropped.

The snippet is also exported, for install pages:
`import { installSnippet, STUB } from '@weldsuite/panel-sdk/install'`.

### npm

For apps that bundle their own code:

```ts
import { init } from '@weldsuite/panel-sdk';

const panel = init({ token: 'wpk_…' });
panel.track('Signed up', { plan: 'pro' });
```

`init({ token, host?, apiHost?, debug?, recorder?, webVitals?, vitals?, redactPage?, recording? })`
returns at once. It fetches the
project's settings from the collector (`host`, default
`https://app.weldsuite.eu`) and keeps the calls made in the meantime. On the
server (no `window`) it returns a client that does nothing, so it is safe to
call during server rendering. For `recorder` and `recording`, see "Session
recordings"; for `redactPage`, "Private addresses and titles".

## API

The same on `window.weldpanel` and on what `init()` returns.

| Call | Does |
|---|---|
| `track(name, props?)` | A custom event. `name`: starts with a letter or digit, then letters, digits, spaces and `_ . : / -`, at most 100 characters; names starting with `$` are the SDK's own. `props`: a flat object, at most 50 keys, keys like identifiers (`plan`, `seat_count`), values strings (cut to 2048 characters), finite numbers, booleans or `null`. Invalid events and properties are dropped. |
| `identify(userId)` | Who the visitor is: your user id (1 to 255 characters, no control characters). Sends one `$identify` event linking the browser's anonymous id to the user, then adds `user_id` to every event, also on later visits. Calling it again with the same id does nothing; with a different id, it first does a `reset()`, so two people sharing a browser don't merge. Needs consent. |
| `reset()` | Forget the user id and start a new anonymous id and session. Call it when someone logs out. |
| `people.set(props)` | Set properties on the identified user's profile. `email` and `name` are the profile's own `$email` and `$name`; `$avatar` and `$created` can be set too. Same value rules as `track()`. |
| `people.set_once(props)` | Only the properties the profile doesn't have yet. |
| `people.unset(key or keys)` | Remove properties. |
| `people.increment(key, by = 1)` or `people.increment({ key: by })` | Add to numeric properties (negative to subtract). |
| `consent.grant()` | The visitor agreed: from now on keep an anonymous id and a session id. |
| `consent.revoke()` | The visitor withdrew: delete everything stored and go back to cookieless counting. |
| `optOut()` | Send nothing at all, on this page and on later visits, until `optIn()`. Deletes everything stored. |
| `optIn()` | Undo `optOut()`. Consent goes back to the project's default (cookieless until `grant()`, unless the project needs no consent). |
| `register(props)` | Super properties: added to every later event (the event's own properties win). Same key and value rules as `track()`. Kept in localStorage with consent, in memory before it. |
| `registerOnce(props)` | Only the super properties not set yet. |
| `unregister(key)` | Remove a super property. |
| `group(type, key, props?)` | The visitor belongs to a group: `group('company', 'acme')` puts `$group_company: 'acme'` on every later event. `type`: lower case letters, digits and `_`, starting with a letter, at most 32; `key`: 1 to 255 characters (a number becomes text). `props` update the group's profile. A project collects at most five group types; the collector drops the rest. |
| `groups.set(type, key, props)` / `groups.set_once` / `groups.unset(type, key, keys)` | A group's profile, any group. `name` is the profile's `$name`. |
| `resetGroups()` | Leave every group. |
| `getDistinctId()` / `getSessionId()` | The user id (else the anonymous id) and the session id; `null` without consent. |
| `flush()` | Send waiting events now. Returns a promise. |
| `version` | The SDK version. |

`identify()` and the `people` calls need consent (or a project that needs
none) and are dropped without it, and `people` calls need `identify()` first.
Profile and group updates are sent with the next batch of events, never on
their own. Groups wait for consent, like `identify()`: before
`consent.grant()` the membership is kept in memory only, events carry no
`$group_` properties and group updates are dropped. `reset()` also clears the
super properties and groups.

Every event (except `$webvitals`) also carries the visitor's **first touch**,
taken once from the first page seen: `$initial_referrer` (without its query
string, `$direct` without a referrer), `$initial_referring_domain`,
`$initial_utm_source` / `_medium` / `_campaign` / `_content` / `_term` and
`$initial_landing_path`. `identify()` also sends them to the profile with
`set_once`. Before consent they live in memory for the page only.

## Consent and what is stored

Every project has a consent mode, set in WeldPanel (ADR PANEL-006).

**Consent required** (the default, for sites with EU visitors). Until the site
calls `consent.grant()` the SDK is cookieless: it writes nothing to cookies,
localStorage or sessionStorage, sends no visitor, session or user id, drops
`identify()` and `people` calls, and doesn't load the recording plugin. Visits
are still counted: the collector derives a daily-rotating anonymous hash on
the server, which cannot follow anyone across days. Frustration signals and
errors are counted cookielessly too, like pageviews.

After `grant()` the SDK keeps:

- localStorage `weldpanel:<project token>`:
  - `a`: an anonymous id, `a_` + a random UUID;
  - `s`: a session id, `s_` + a random UUID, replaced after 30 minutes without
    events;
  - `t`: the time of the last event;
  - `g`: whether the ids come from `grant()`;
  - `u`: the user id from `identify()`, if any;
  - `p`, `r`, `f`: super properties, groups and first-touch properties.
- localStorage `weldpanel:<project token>:rec`, only for projects that record
  sessions: whether this session is recorded and the number of the next
  recording chunk, shared by the session's tabs.
- sessionStorage `weldpanel:<project token>`: this tab's last page (to spot
  quick backs across page loads), the errors already reported this session,
  and the heatmap page groups already snapshotted.

The grant is remembered on later visits until `consent.revoke()` deletes all
of it. Events already queued when consent changes are sent under the consent
they were collected with. A revoke or opt-out in one tab takes effect at once
in the site's other open tabs.

**No consent needed** (`consentMode: 'none'`, for sites that don't need it).
The SDK behaves as if `grant()` had been called from the start. If the project
later switches back to "consent required", ids that were not created by
`grant()` are deleted on the visitor's next page load.

**Global Privacy Control.** When the browser sends `navigator.globalPrivacyControl`,
the SDK counts the visitor cookielessly until the site calls `grant()`, in
both modes.

**Opt-out.** `optOut()` stores one flag, `weldpanel:optout`, and the SDK sends
nothing while it is set.

## What is collected

Every event has:

| Field | Value |
|---|---|
| `event_id` | A random UUID, so a retried batch is not counted twice |
| `ts` | When it happened (browser clock; the collector corrects for skew) |
| `url`, `title` | The page (URLs over 2048 characters lose their hash, then their query string) |
| `referrer` | `document.referrer`, on the first pageview of a page load only |
| `viewport_w` | The window width in CSS pixels |
| `anon_id`, `session_id` | Only with consent |
| `user_id` | Only with consent, after `identify()` |

The collector adds country, region and city (from the IP, which is not
stored), device, browser and OS (from the user agent), and UTM parameters
(from the URL).

The events:

- **`$pageview`**: when the page loads, and on single-page-app navigation
  (`history.pushState` / `replaceState`, back and forward). Each URL counts
  once: a `replaceState` to the same URL or a jump to an anchor (`#faq`) is
  not a new page, a hash route (`#/settings`, `#!/settings`) is. A page
  restored from the back/forward cache counts again.
- **`$pageleave`**: when the visitor navigates away within the app or the page
  is hidden for good (`pagehide`), with `scroll_depth`: the furthest point
  seen, as a percentage of the page height.
- **`$autocapture`**: clicks on things people click to do something (links,
  buttons, submit and button inputs, `summary`, `[role=button|link|menuitem|tab]`)
  and form submits, when the project has autocapture on. It records:
  - `el.tag` and `el.selector`: the element and up to two ancestors, as tag,
    id and up to three class names (`section.hero > div.card > button.cta`);
  - `el.action`: `click` or `submit`;
  - `x`, `y`: the click position in the document, and `rel_x`, `rel_y`: where
    in the element's box it landed, from 0 to 1, for heatmaps (not for
    keyboard clicks or submits);
  - `el.text`, depending on the project's masking level: none with **strict**;
    with **balanced** and **relaxed**, the element's visible text, whitespace
    collapsed, cut to 255 characters, with email addresses, runs of four or
    more digits and seven or more digits written in groups (`123-45-678`,
    `+31 6 12 34 56 78`) replaced by `*`. For a submit, the submit button's
    text.
- **`$identify`**: from `identify()`, with `anon_id` and `user_id`.
- **Frustration signals**, worked out in the browser:

  | Event | When | Carries |
  |---|---|---|
  | `$rageclick` | 3 or more clicks within 700 ms and 30 px of each other (once per burst) | `el`, `x`, `y`, `rel_x`, `rel_y` |
  | `$deadclick` | a click on something that looks clickable (a link, a button, `[role=button]`, a submit or button input, `[onclick]`, or anything with `cursor: pointer`) after which, for 1 second, the page doesn't change, navigate, start a request (`fetch` or XHR), move focus or scroll. Fields, labels, downloads, `mailto:` / `tel:` links and clicks with a modifier key don't count. | `el`, `x`, `y`, `rel_x`, `rel_y` |
  | `$quickback` | back on the previous page within 7 seconds (in a single-page app, and across full page loads with consent) | `props.$from`: the path left |
  | `$excessivescroll` | the scroll direction changes 4 or more times while scrolling past 3 window heights, within 20 seconds (once per page) | `scroll_depth` |
  | `$exception` | an uncaught error or unhandled promise rejection; each message, script and line once per session (at most 20 a page load) | `error_message` (emails and long numbers masked), `props.$source` (the script URL without its query), `props.$line`, `props.$col` |

  Rage and dead clicks are click capture, so they follow the project's
  autocapture setting. The dead-click check observes the page only for the
  second after such a click; to see requests it wraps `window.fetch` and
  `XMLHttpRequest.prototype.send`, which only note the time (the SDK's own
  requests don't count).
- **`$webvitals`**: Core Web Vitals, one event per page view, sent when the
  page is hidden or left, or on a single-page-app route change: `$lcp`,
  `$inp`, `$fcp`, `$ttfb` (milliseconds) and `$cls`, the elements behind
  them as `$lcp_el`, `$inp_el`, `$cls_el` (short CSS selectors) and
  `$nav_type` (`navigate`, `reload`, `back_forward`, `prerender`, or `soft`
  for a route change). Only metrics the browser measured are there. Sent
  before consent too, always without ids or other properties, and nothing is
  stored. The measuring is a small plugin loaded from `{collector}/v.js`
  (bundlers: `init({ vitals: watchVitals })` with `watchVitals` from
  `@weldsuite/panel-sdk/vitals`); turn it off with `webVitals: false` or
  `data-web-vitals="false"`.
- **Custom events** from `track()`, with their properties.

Never collected: what visitors type or pick. The SDK does not read the value
of any `input`, `textarea` or `select` (not even a submit button's label, which
is its value), and text inside those elements is skipped.

Per element:

- `data-panel-block`: clicks and submits on the element or inside it are not
  captured at all, and recordings show an empty box of the same size.
- `data-panel-mask`: the element's text is not sent (the click still is), and
  recordings mask its text and fields.
- `data-panel-unmask`: recordings show the element's text and fields even
  where the masking level would mask them (never a password or card field).

Pages matching the project's **excluded URLs** (patterns on the path, `*` for
any characters, for example `/admin/*`) send nothing: no pageview, page leave,
click, custom event, identity link, profile update, frustration signal or
recording.

### Private addresses and titles

In an app whose addresses or titles name what must not leave the browser
(record ids, search terms, tokens, a customer's name in the tab title), pass
`redactPage` to `init()`. It gets a page, `{ url, title }`, and returns the
page as events should describe it, with an absolute URL: the route template,
say.

```ts
init({
  token: 'wpk_…',
  redactPage: ({ url }) => {
    const u = new URL(url);
    if (u.origin !== location.origin) return { url: `${u.origin}/`, title: '' };
    const path = routeTemplateOf(u.pathname); // '/companies/:id'
    return { url: `${u.origin}${path}`, title: path };
  },
});
```

It rewrites, before each batch is sent, every address and title events carry:
`url` and `title`, `referrer`, the first-touch `$initial_referrer`,
`$initial_referring_domain` and `$initial_landing_path` (on events and on the
profile), `$quickback`'s `$from`, and an inline script's `$source` (which is
the page). Where an event has no title (a referrer, which may be another
site's address, or a path) it gets an empty one. Excluded URLs and heatmap
page groups still match the real path. If it throws or returns no
`{ url, title }`, events carry the site's origin and no title. It doesn't
touch element text (use `data-panel-mask`), error messages or the properties
you send. The script snippet has no `redactPage`.

## Session recordings

When the project records sessions, the SDK loads the recording plugin, rrweb's
`record()` (MIT), from `{collector}/rec.js`, only when all of these hold:

- the visitor has consented (or the project needs no consent);
- the session is sampled: decided once per session, at the project's sample
  rate, and kept with the session so every tab and page of it agrees;
- the project's quota and settings allow recordings;
- the page isn't excluded (recording stops on an excluded page and starts again
  after it);
- the browser has `CompressionStream` (otherwise nothing is recorded).

Apps that bundle the SDK can bundle the plugin too, instead of loading it from
the collector:

```ts
import { init } from '@weldsuite/panel-sdk';
import { createRecorder } from '@weldsuite/panel-sdk/recorder';

init({ token: 'wpk_…', recorder: createRecorder });
```

`init({ token: 'wpk_…', recording: false })` never records a session or sends
a heatmap background from this app, whatever the project's settings say: the
plugin isn't loaded, and `recorder` is ignored. Everything else is collected
as usual.

Masking follows the project's masking level:

| Level | Text | Fields | Images |
|---|---|---|---|
| **strict** | masked | masked | blocked |
| **balanced** (default) | visible, except text typed into `contenteditable` elements | masked | visible |
| **relaxed** | visible | sensitive fields (below) and fields inside `data-panel-mask` masked, others visible | visible |

At every level:

- Passwords and payment card fields are masked, also after a "show password"
  toggle and inside `data-panel-unmask`. A field counts as one by
  `type="password"`, `autocomplete` (`current-password`, `new-password`,
  `cc-…`) or its name, id, labels, `aria-label` or placeholder (password,
  wachtwoord, card number, cvc, cvv, …).
- Sensitive fields are masked: `type` `email`, `tel`, `hidden` or `file`;
  `autocomplete` `email`, `tel…`, `username`, `one-time-code` or `bday…`;
  `inputmode` `email` or `tel`; or words in the name, id, labels, `aria-label`
  or placeholder such as email, phone, IBAN, BSN, SSN, PIN, OTP, verification
  code, token, secret, account number or date of birth (also in Dutch). Only
  `data-panel-unmask` shows one.
- Passwords, card and sensitive fields show a fixed `********`, so their
  length isn't recorded. Other masked text and fields keep their shape
  (`****`), so the layout replays as it was.
- `data-panel-mask` / `data-panel-unmask` / `data-panel-block` adjust per
  element.
- The page's address keeps no secret or personal parameter values: the value
  of `token`, `code`, `key`, `password`, `email`, `phone`, `iban`, `pin` and
  the other parameters the collector leaves out of events' URLs becomes `*`,
  as does any value holding an email address; a user name and password before
  the host are dropped.
- Canvas, video and audio, cross-origin iframes, fonts and scripts are not
  recorded, and recordings carry no console output or network requests.

Recordings are sent in chunks, gzipped, to `POST {collector}/r`: every 10
seconds, at about 64 KB of events, when the tab is hidden and on page hide.
Each page view starts with a full snapshot (a new chunk). Only the visible tab
records: hidden, it sends what it has and stops; shown again, it starts over
with a full snapshot. After 30 minutes without input the recording pauses
until the visitor's next event.

**Heatmap backgrounds.** When the project asks for one (a page group and device
class without a recent recording), the next consented visitor on a matching
page and device class sends one masked full snapshot of it to
`POST {collector}/snap`, two seconds after the page is shown, at most once per
page group per browser session. This loads the plugin even when the session
isn't recorded.

## Server

```ts
import { createPanelServer } from '@weldsuite/panel-sdk/server';

const panel = createPanelServer({ secretKey: process.env.WELDPANEL_SECRET_KEY! });

panel.track({ name: 'Subscription renewed', distinctId: user.id, userId: user.id, props: { plan: 'pro' } });
panel.identify({ userId: user.id, anonId }); // the browser's anonymous id, e.g. sent along at sign-up
panel.people.set(user.id, { email: user.email, plan: 'pro' });
panel.people.increment(user.id, 'renewals');
panel.track({ name: 'Invoice paid', distinctId: user.id, groups: { company: account.id } });
panel.groupSet('company', account.id, { name: account.name, plan: 'pro' });
await panel.flush();

await panel.import(historicalOrders.map((o) => ({ name: 'Order placed', distinctId: o.customerId, timestamp: o.createdAt })));
```

Plain `fetch`, so it runs on Node 18+, Cloudflare Workers, Deno and Bun.
Create a secret key (`wps_…`) in WeldPanel; keep it on the server.

| Call | Does |
|---|---|
| `createPanelServer({ secretKey, collectorUrl?, fetch?, onError? })` | A client. `collectorUrl` defaults to `https://app.weldsuite.eu`. |
| `track({ name, distinctId, userId?, anonId?, url?, title?, props?, groups?, timestamp?, eventId? })` | Queue an event. `groups` (`{ company: 'acme' }`) become `$group_<type>` properties. `distinctId` is required: whoever you count as the visitor. Timestamps up to 7 days old. `eventId` (8 to 64 characters) makes a repeat count once. |
| `identify({ userId, anonId })` | Link a browser's anonymous id to a user, like the browser's `identify()`. |
| `people.set` / `set_once` / `unset` / `increment` | As in the browser, with the user id first: `people.set(userId, props)`. |
| `groupSet(type, key, props)` | A group's profile, like `groups.set()` in the browser. |
| `flush()` | Send what is queued, 100 events and 50 profile updates a request, to `POST /v1/track`. Resolves to `{ accepted, dropped }`; rejects with a `PanelServerError` (`status`, `code`) when the collector refuses, e.g. 401 for a bad or revoked key. |
| `import(events)` | Historical events (timestamps up to 5 years old), sent now in requests of 1000 to `POST /v1/import`. Resolves to `{ accepted, dropped }`. |

Events are sent when you call `flush()`, or as soon as 100 are waiting (a
failure of that send goes to `onError`, by default `console.error`). Call
`flush()` before the process or request ends, for example
`ctx.waitUntil(panel.flush())` on Workers. A network failure, a 429 or a 5xx is
retried once after a second. Server events get no location or device
enrichment.

## Your own domain

Ad blockers block requests to analytics hosts; requests to your own domain go
through. Forward a path on your site (`/wp` below) to the collector and load the
script from there; it then sends to the same path by itself:

```html
<script async src="https://example.com/wp/s.js" data-project="wpk_…"></script>
```

`import { PROXY_RECIPES, proxyRecipe } from '@weldsuite/panel-sdk/install'` has
the recipes for Next.js rewrites, Vercel (`vercel.json`), a Cloudflare Worker and
nginx (`proxyRecipe(kind, { path, collector })` for another path). Each sends the
visitor's address as the first `X-Forwarded-For` hop, which the collector uses
for the cookieless id, IP filters and rate limits (and never stores), and, where
the proxy knows it, the location as `X-WeldPanel-Country` / `-Region` / `-City`
(Vercel's `x-vercel-ip-*` headers are read too); otherwise the location is the
proxy's. Cookies are not forwarded.

## Sending

Events are queued and sent every 5 seconds, or as soon as 20 are waiting, as
`text/plain` JSON (no CORS preflight) to `POST {collector}/e`, in batches of at
most 100 events, 50 profile updates, 50 group updates and 64 KiB. When the page is hidden or
closed, the queue goes out with `navigator.sendBeacon`, or `fetch` with
`keepalive` where beacons are missing or refused. A batch that fails to send
because of a network error is tried once more after a second or two. No
cookies or credentials are sent.

## Development

```bash
pnpm --filter @weldsuite/panel-sdk test        # vitest, jsdom
pnpm --filter @weldsuite/panel-sdk type-check
pnpm --filter @weldsuite/panel-sdk build       # dist/panel.global.js (/s.js) and dist/panel-recorder.global.js (/rec.js)
```

The build fails if the core script is over 10 KB gzipped, or the recording
plugin over 80 KB. panel-ingest imports both bundles as text and serves them.

`src/wire.ts` is a plain copy of the collector's Zod schema
(`packages/domains/panel/src/wire.ts`), so the bundle carries no zod. Change
both together; `src/wire.contract.test.ts` checks them against each other,
including what the browser client and the server client actually send.
`buildBatches()` (exported from the package root) is the function the
transport uses to turn events into request bodies, so the collector can test
what browsers will actually send:

```ts
import { buildBatches } from '@weldsuite/panel-sdk';

const [batch] = buildBatches({
  token: 'wpk_…',
  consent: false,
  events: [{ name: '$pageview', url: 'https://example.com/' }],
});
```
