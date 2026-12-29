/**
 * The apps whose headline numbers WeldInsights shows (ADR EVT-023): every app
 * with an Analytics overview that answers `POST <apiPrefix>/metrics` with
 * `headlines: true`. The one place to add an app to the dashboard; the order is
 * the order of the sections.
 */
export interface InsightApp {
  /** The permission app code (`weldcrm`). */
  app: string;
  /** The app's analytics route prefix (`/api/crm-analytics`). */
  apiPrefix: string;
  /** The app's own Analytics overview. */
  analyticsHref: string;
}

export const INSIGHT_APPS: readonly InsightApp[] = [
  { app: 'weldcrm', apiPrefix: '/api/crm-analytics', analyticsHref: '/weldcrm/analytics' },
  { app: 'weldmail', apiPrefix: '/api/mail-analytics', analyticsHref: '/weldmail/analytics' },
  { app: 'weldstash', apiPrefix: '/api/stash-analytics', analyticsHref: '/weldstash/analytics' },
  { app: 'weldforms', apiPrefix: '/api/forms-analytics', analyticsHref: '/weldforms/analytics' },
  { app: 'weldsign', apiPrefix: '/api/sign-analytics', analyticsHref: '/weldsign/analytics' },
  { app: 'weldcommerce', apiPrefix: '/api/commerce-analytics', analyticsHref: '/weldcommerce/analytics' },
  { app: 'weldreach', apiPrefix: '/api/reach/analytics', analyticsHref: '/weldreach/analytics' },
  { app: 'weldhr', apiPrefix: '/api/weldhr/analytics', analyticsHref: '/weldhr/analytics' },
  { app: 'weldads', apiPrefix: '/api/ads-analytics', analyticsHref: '/weldads/analytics' },
  { app: 'weldcall', apiPrefix: '/api/call-analytics', analyticsHref: '/weldcall/analytics' },
  { app: 'weldmeet', apiPrefix: '/api/meet-analytics', analyticsHref: '/weldmeet/analytics' },
  { app: 'weldcalendar', apiPrefix: '/api/calendar-analytics', analyticsHref: '/weldcalendar/analytics' },
  { app: 'weldmerge', apiPrefix: '/api/merge/analytics', analyticsHref: '/weldmerge/analytics' },
  { app: 'weldknow', apiPrefix: '/api/knowledge/analytics', analyticsHref: '/weldknow/analytics' },
  { app: 'weldchat', apiPrefix: '/api/chat-analytics', analyticsHref: '/weldchat/analytics' },
  { app: 'welddata', apiPrefix: '/api/welddata/analytics', analyticsHref: '/welddata/analytics' },
];
