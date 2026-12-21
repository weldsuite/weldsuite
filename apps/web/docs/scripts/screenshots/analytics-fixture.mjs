// Fixtures for the Analytics overview of an app (`GET /api/<app>-analytics/overview`):
// the last 30 days, compared with the 30 before. Shared by the apps' screenshot lists.
import { daysAgo } from './shot.mjs'

export const isoDay = (d) => daysAgo(d).slice(0, 10)
export const count = (value) => ({ kind: 'count', value })
export const money = (minor, currency = 'EUR') => ({ kind: 'money', totals: [{ currency, minor }] })
export const ratio = (numerator, denominator) => ({
  kind: 'ratio', numerator, denominator, value: Math.round((numerator / denominator) * 10000) / 10000,
})
export const duration = (medianMinutes, averageMinutes, n) => ({
  kind: 'duration', medianSeconds: Math.round(medianMinutes * 60), averageSeconds: Math.round(averageMinutes * 60), count: n,
})
export const change = (direction, percent, good) => ({ direction, percent, good })
export const row = (key, label, value) => ({ key, label, value, previous: null })
export const sum = (values) => values.reduce((a, b) => a + b, 0)

/** A catalogue entry, as the overview lists it. */
export function metric(app, id, labelKey, kind, extra = {}) {
  return {
    id, app, labelKey, description: '', kind, polarity: 'neutral', buckets: ['hour', 'day', 'week', 'month'],
    dimensions: [], filters: [], compare: true, source: 'live', headline: true, ...extra,
  }
}

/** Count points per day, oldest first (`values` has 30 entries, or 30 for the previous period with `offset` 59). */
export const dayPoints = (values, offset = 29) => values.map((v, i) => ({ start: isoDay(offset - i), value: count(v) }))

/** The range block of the answer. */
export const range = () => ({
  key: 'last_30_days', from: isoDay(29), to: isoDay(0), timeZone: 'Europe/Amsterdam', bucket: 'day',
  previous: { from: isoDay(59), to: isoDay(30) }, limited: false,
})

export const overview = (app, parts) => ({ app, asOf: new Date().toISOString(), range: range(), ...parts })
