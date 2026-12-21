// WeldForms: the Analytics overview (weldforms/analytics.md), in the shape of
// `GET /api/forms-analytics/overview`.
import { change, count, dayPoints, duration, metric, overview, ratio, row, sum } from './analytics-fixture.mjs'
import { fixtures, moduleShot } from './shot.mjs'

const responsesByDay = [14, 12, 3, 2, 16, 18, 15, 13, 11, 3, 2, 17, 19, 16, 14, 12, 2, 3, 18, 16, 15, 13, 10, 3, 2, 17, 15, 14, 13, 11]
const responsesBefore = [12, 10, 2, 2, 14, 15, 13, 11, 9, 2, 2, 15, 16, 14, 12, 10, 2, 2, 15, 14, 13, 11, 9, 2, 2, 14, 13, 12, 11, 9]
const startedByDay = [19, 16, 4, 3, 21, 23, 20, 17, 15, 4, 3, 22, 24, 21, 18, 16, 3, 4, 23, 21, 20, 17, 14, 4, 3, 22, 20, 18, 17, 15]
const startedBefore = [17, 14, 3, 3, 19, 20, 18, 15, 13, 3, 3, 20, 21, 19, 16, 14, 3, 3, 20, 19, 18, 15, 13, 3, 3, 19, 18, 16, 15, 13]

const formsMetric = (id, labelKey, kind, extra = {}) =>
  metric('weldforms', id, labelKey, kind, { dimensions: ['form', 'source'], filters: ['formId'], ...extra })

const formsOverview = overview('weldforms', {
  metrics: [
    formsMetric('forms.responses', 'forms.responses', 'count'),
    formsMetric('forms.started', 'forms.started', 'count'),
    formsMetric('forms.completion_rate', 'forms.completionRate', 'ratio', { polarity: 'higher_is_better', buckets: ['day', 'week', 'month'] }),
    formsMetric('forms.time_to_complete', 'forms.timeToComplete', 'duration', { polarity: 'lower_is_better', buckets: ['day', 'week', 'month'] }),
  ],
  kpis: [
    { metric: 'forms.responses', value: count(sum(responsesByDay)), previous: count(sum(responsesBefore)), change: change('up', 11.5, null) },
    { metric: 'forms.started', value: count(sum(startedByDay)), previous: count(sum(startedBefore)), change: change('up', 10.6, null) },
    { metric: 'forms.completion_rate', value: ratio(sum(responsesByDay), sum(startedByDay)), previous: ratio(sum(responsesBefore), sum(startedBefore)), change: change('up', 0.8, true) },
    { metric: 'forms.time_to_complete', value: duration(2.5, 3.4, 316), previous: duration(2.9, 3.8, 284), change: change('down', -13.8, true) },
  ],
  series: [
    { metric: 'forms.responses', bucket: 'day', points: dayPoints(responsesByDay), previous: dayPoints(responsesBefore, 59) },
    { metric: 'forms.started', bucket: 'day', points: dayPoints(startedByDay), previous: dayPoints(startedBefore, 59) },
  ],
  breakdowns: [
    {
      metric: 'forms.responses',
      dimension: 'form',
      rows: [row('frm_1', 'Customer satisfaction', count(158)), row('frm_2', 'Event registration', count(97)), row('frm_3', 'Contact request', count(61))],
      other: null,
    },
    {
      metric: 'forms.responses',
      dimension: 'source',
      rows: [row('link', 'link', count(171)), row('invitation', 'invitation', count(88)), row('qr', 'qr', count(41)), row('direct', 'direct', count(16))],
      other: null,
    },
  ],
})

const mockRoutes = fixtures([['GET /api/forms-analytics/overview', () => ({ data: formsOverview })]])

export default [
  moduleShot('weldforms-analytics.png', '/weldforms/analytics', 'text=Completion rate', {
    selector: '[data-video-frame]',
    mockRoutes,
    steps: async (page) => {
      await page.mouse.move(160, 800)
    },
  }),
]
