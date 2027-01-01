/**
 * The runtime config the help screenshots run under: weldsuite.eu's own
 * `/config.json` (https://app.weldsuite.eu/config.json), without its sign-in,
 * realtime and analytics settings. The platform hides every feature listed in
 * `unavailableFeatures` (`lib/edition.ts`), so a screenshot shows what a
 * weldsuite.eu workspace shows, not what a local `pnpm dev` without a backend
 * shows (everything).
 *
 * The API goes to `PREVIEW_API_ORIGIN`, a host that never resolves: each shot
 * answers the requests it needs from fixtures (`mockApi`) and the rest fail
 * fast, which the shell's widgets tolerate.
 *
 * Refresh `unavailableFeatures` and `modules` from the live document when
 * the EU install gains or loses a feature
 * (`UNAVAILABLE_FEATURES` in `rust/bins/weldsuite/src/edition.rs`).
 */
export const PREVIEW_API_ORIGIN = 'https://api.preview.invalid'

export const euRuntimeConfig = {
  backend: 'rust',
  edition: 'eu',
  billingProvider: 'mollie',
  apiBaseUrl: PREVIEW_API_ORIGIN,
  ai: {
    defaultProvider: 'mistral',
    providers: [
      { id: 'mistral', keySources: ['weldsuite'], region: 'eu' },
      { id: 'anthropic', keySources: ['weldsuite', 'own'], region: 'outside-eu' },
      { id: 'openai', keySources: ['own'], region: 'outside-eu' },
    ],
  },
  modules: [
    'core', 'crm', 'desk', 'mail', 'flow', 'books', 'commerce', 'stash', 'host', 'calendar', 'meet', 'chat',
    'call', 'connect', 'agent', 'data', 'know', 'hr', 'social', 'ads', 'pass', 'reach', 'sheets', 'sign',
    'docs', 'panel', 'board', 'merge', 'forms', 'slides', 'bound', 'photos',
  ],
  unavailableFeatures: [
    'paid-apps',
    'company-logos',
    'helpcenter-custom-domains',
    'helpcenter-hosting',
    'payroll-digipoort',
    'meet-transcription',
    'meet-recordings',
    'data-regions',
    'integration-sync',
    'desk-call-translation',
    'reach-billing',
    'agent-sandbox',
    'vat-digipoort',
    'kvk-digipoort',
    'weldpass-sync',
    'call-inbound',
    'call-voice-agent',
    'books-public-link',
  ],
  videoProvider: 'livekit',
  // Where booking, meeting and API links point; the app hides them without it.
  env: {
    VITE_BOOKING_PORTAL_URL: 'https://book.weldsuite.eu',
    VITE_EXTERNAL_API_URL: 'https://api.weldsuite.eu',
    VITE_MEETING_PORTAL_URL: 'https://meet.weldsuite.eu',
  },
}
