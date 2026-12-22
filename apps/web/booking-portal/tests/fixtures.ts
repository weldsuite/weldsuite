import type { PageInfo } from '@/lib/contract'

/** A page open Monday to Friday, 09:00-17:00 in Amsterdam, 30 minutes, with one required and one select question. */
export const info: PageInfo = {
  workspace: { slug: 'acme', name: 'Acme', logoUrl: null },
  host: { name: 'Ada Host' },
  page: {
    id: 'bp_1',
    name: 'Intro call',
    slug: 'intro-call',
    description: 'A short call.',
    duration: 30,
    color: '#2563eb',
    locationType: 'video',
    locationValue: null,
    availability: Object.fromEntries(
      ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'].map((day) => [day, [{ start: '09:00', end: '17:00' }]]),
    ),
    dateOverrides: [],
    questions: [
      { id: 'q1', label: 'Company', type: 'text', required: true },
      { id: 'q2', label: 'Topic', type: 'select', required: false, options: ['Sales', 'Support'] },
    ],
    minNotice: 60,
    maxAdvance: 60,
    confirmationMessage: null,
    timezone: 'Europe/Amsterdam',
  },
}
