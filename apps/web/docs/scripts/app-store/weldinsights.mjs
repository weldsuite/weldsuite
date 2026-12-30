// WeldInsights' App Store images: Velvoort Cycles' headline numbers from
// WeldCRM, WeldMail, WeldStash, WeldForms and WeldSign on one dashboard. Each
// section is answered by its app's `POST /api/<app>-analytics/metrics`, as the
// real dashboard asks it (`headlines: true`); the preview route installs every app
// with analytics, and the ones without data here come after WeldSign. Data from `./company.mjs`.
import { appShot, velvoort } from './shot.mjs'
import { change, count, duration, isoDay, metric, money, ratio } from '../screenshots/analytics-fixture.mjs'

/** A headline metric's answer: its value, the previous period's and the change. */
const result = (id, value, previous, delta) => ({
  id,
  value,
  previous,
  change: delta,
  series: null,
  breakdown: null,
  error: null,
})

/**
 * Each app's headlines over 30 days (`scale` 1) or this quarter (`scale` 3):
 * the catalogue entries and the values, in the catalogue's order.
 */
const HEADLINES = {
  crm: (s) => ({
    app: 'weldcrm',
    metrics: [
      metric('weldcrm', 'crm.won_value', 'crm.wonValue', 'money', { polarity: 'higher_is_better' }),
      metric('weldcrm', 'crm.deals_won', 'crm.dealsWon', 'count', { polarity: 'higher_is_better' }),
      metric('weldcrm', 'crm.win_rate', 'crm.winRate', 'ratio', { polarity: 'higher_is_better' }),
      metric('weldcrm', 'crm.new_leads', 'crm.newLeads', 'count', { polarity: 'higher_is_better' }),
    ],
    results: [
      result('crm.won_value', money(18_460_000 * s), money(16_420_000 * s), change('up', 12.4, true)),
      result('crm.deals_won', count(23 * s), count(21 * s), change('up', 9.5, true)),
      result('crm.win_rate', ratio(23 * s, 51 * s), ratio(21 * s, 50 * s), change('up', 7.4, true)),
      result('crm.new_leads', count(142 * s), count(151 * s), change('down', 6, false)),
    ],
  }),
  mail: (s) => ({
    app: 'weldmail',
    metrics: [
      metric('weldmail', 'mail.received', 'mail.received', 'count'),
      metric('weldmail', 'mail.sent', 'mail.sent', 'count'),
      metric('weldmail', 'mail.first_reply_time', 'mail.firstReplyTime', 'duration', { polarity: 'lower_is_better' }),
    ],
    results: [
      result('mail.received', count(3_412 * s), count(3_198 * s), change('up', 6.7, null)),
      result('mail.sent', count(1_987 * s), count(1_904 * s), change('up', 4.4, null)),
      result('mail.first_reply_time', duration(130, 205, 1_204 * s), duration(151, 236, 1_150 * s), change('down', 13.9, true)),
    ],
  }),
  stash: (s) => ({
    app: 'weldstash',
    metrics: [
      metric('weldstash', 'stash.units_in', 'stash.unitsIn', 'count'),
      metric('weldstash', 'stash.units_out', 'stash.unitsOut', 'count'),
      metric('weldstash', 'stash.pick_lists_completed', 'stash.pickListsCompleted', 'count', { polarity: 'higher_is_better' }),
      metric('weldstash', 'stash.pick_time', 'stash.pickTime', 'duration', { polarity: 'lower_is_better' }),
    ],
    results: [
      result('stash.units_in', count(4_860 * s), count(5_020 * s), change('down', 3.2, null)),
      result('stash.units_out', count(5_214 * s), count(4_870 * s), change('up', 7.1, null)),
      result('stash.pick_lists_completed', count(1_236 * s), count(1_144 * s), change('up', 8, true)),
      result('stash.pick_time', duration(11, 14, 1_236 * s), duration(12, 15, 1_144 * s), change('down', 6.2, true)),
    ],
  }),
  forms: (s) => ({
    app: 'weldforms',
    metrics: [
      metric('weldforms', 'forms.responses', 'forms.responses', 'count', { polarity: 'higher_is_better' }),
      metric('weldforms', 'forms.completion_rate', 'forms.completionRate', 'ratio', { polarity: 'higher_is_better' }),
      metric('weldforms', 'forms.time_to_complete', 'forms.timeToComplete', 'duration', { polarity: 'lower_is_better' }),
    ],
    results: [
      result('forms.responses', count(384 * s), count(341 * s), change('up', 12.6, true)),
      result('forms.completion_rate', ratio(384 * s, 522 * s), ratio(341 * s, 486 * s), change('up', 4.9, true)),
      result('forms.time_to_complete', duration(3.2, 4.1, 384 * s), duration(3.4, 4.4, 341 * s), change('down', 5.9, true)),
    ],
  }),
  sign: (s) => ({
    app: 'weldsign',
    metrics: [
      metric('weldsign', 'sign.sent', 'sign.sent', 'count'),
      metric('weldsign', 'sign.completed', 'sign.completed', 'count', { polarity: 'higher_is_better' }),
      metric('weldsign', 'sign.time_to_sign', 'sign.timeToSign', 'duration', { polarity: 'lower_is_better' }),
    ],
    results: [
      result('sign.sent', count(47 * s), count(39 * s), change('up', 20.5, null)),
      result('sign.completed', count(41 * s), count(36 * s), change('up', 13.9, true)),
      result('sign.time_to_sign', duration(28 * 60, 48 * 60, 41 * s), duration(33 * 60, 55 * 60, 36 * s), change('down', 15.2, true)),
    ],
  }),
}

/** The days of a range key, as the server answers them. */
function rangeOf(key) {
  if (key === 'this_quarter') {
    const now = new Date()
    const start = new Date(Date.UTC(now.getUTCFullYear(), Math.floor(now.getUTCMonth() / 3) * 3, 1))
    const days = Math.round((now - start) / 86_400_000)
    return {
      key,
      from: isoDay(days),
      to: isoDay(0),
      timeZone: 'Europe/Amsterdam',
      bucket: 'week',
      previous: { from: isoDay(days + 92), to: isoDay(92) },
      limited: false,
    }
  }
  return {
    key: 'last_30_days',
    from: isoDay(29),
    to: isoDay(0),
    timeZone: 'Europe/Amsterdam',
    bucket: 'day',
    previous: { from: isoDay(59), to: isoDay(30) },
    limited: false,
  }
}

const answer = (part) => ({ json }) => {
  const range = rangeOf(json?.range)
  const headlines = HEADLINES[part](range.key === 'this_quarter' ? 3 : 1)
  return { data: { ...headlines, asOf: new Date().toISOString(), range } }
}

const handlers = [
  ...Object.keys(HEADLINES).map((part) => [`POST /api/${part}-analytics/metrics`, answer(part)]),
]

const restMouse = async (page) => page.mouse.move(1270, 790)

export default [
  appShot(
    'weldinsights',
    1,
    'The Velvoort Cycles dashboard: the headline numbers of WeldCRM, WeldMail and WeldStash over the last 30 days, each with its change',
    '/weldinsights',
    'text=Time to sign',
    { mockRoutes: velvoort(handlers), steps: restMouse },
  ),
  appShot(
    'weldinsights',
    2,
    'The dashboard for this quarter, with the range picker open and the comparison with the previous quarter',
    '/weldinsights?range=this_quarter',
    'text=Time to sign',
    {
      mockRoutes: velvoort(handlers),
      steps: async (page) => {
        // The range picker's button reads the range it shows.
        await page.getByRole('button', { name: /This quarter/ }).first().click()
        await page.getByRole('button', { name: 'Last 90 days' }).waitFor({ state: 'visible' })
        await page.mouse.move(1270, 790)
      },
    },
  ),
  appShot(
    'weldinsights',
    3,
    'The WeldForms and WeldSign sections, each with a link to its own Analytics page',
    '/weldinsights',
    'text=Time to sign',
    {
      mockRoutes: velvoort(handlers),
      steps: async (page) => {
        // End the picture at WeldSign: the sections after it have no fixtures.
        await page.getByRole('region', { name: 'WeldSign' }).evaluate((section) => {
          section.style.scrollMarginBottom = '16px'
          section.scrollIntoView({ block: 'end' })
        })
        await restMouse(page)
      },
    },
  ),
]
