/**
 * The WeldCRM workspace the support videos and the help screenshots show: ten
 * people, three lists and the default Sales pipeline, in euros and with EU
 * phone numbers.
 */
import { daysAgo, list } from '../screenshots/shot.mjs'

export function person(n, first, last, email, title, phone, status, days) {
  const displayName = `${first} ${last}`
  return {
    id: `per_${n}`,
    version: 1,
    createdAt: daysAgo(days),
    updatedAt: daysAgo(Math.max(0, days - 3)),
    deletedAt: null,
    archivedAt: null,
    firstName: first,
    lastName: last,
    fullName: displayName,
    displayName,
    title,
    department: null,
    role: null,
    email,
    directPhone: phone,
    mobilePhone: null,
    avatarUrl: null,
    ownerId: null,
    status,
    lifecycleStage: null,
    rating: null,
    source: null,
    isSupplier: false,
    isLead: false,
    isFavorite: false,
    inCrm: true,
    tags: [],
    customFields: {},
    notes: null,
    partyCode: `P-${1000 + n}`,
  }
}

export const people = [
  person(1, 'Priya', 'Shah', 'priya.shah@northfield.example', 'Procurement Manager', '+31 20 794 1180', 'active', 40),
  person(2, 'Daniel', 'Okafor', 'daniel.okafor@example.org', 'Marketing Lead', '+32 2 588 1270', 'active', 33),
  person(3, 'Mia', 'Chen', 'mia.chen@example.net', 'Event Coordinator', '+49 30 2084 1630', 'prospect', 21),
  person(4, 'Lucas', 'Berg', 'lucas.berg@example.com', 'Office Manager', '+46 8 506 179 00', 'active', 14),
  person(5, 'Sofia', 'Marino', 'sofia.marino@example.com', 'Finance Director', '+39 02 8295 1840', 'active', 9),
  person(6, 'Jonas', 'Vermeulen', 'jonas.vermeulen@example.net', 'Head of Operations', '+32 3 808 2215', 'prospect', 8),
  person(7, 'Elena', 'Petrova', 'elena.petrova@example.org', 'Purchasing Lead', '+359 2 491 7720', 'active', 7),
  person(8, 'Camille', 'Laurent', 'camille.laurent@example.org', 'CEO', '+33 1 84 88 25 10', 'prospect', 5),
  person(9, 'Pieter', 'Bakker', 'pieter.bakker@example.com', 'IT Manager', '+31 30 760 4410', 'active', 3),
  person(10, 'Hannah', 'Whitfield', 'hannah.whitfield@example.com', 'Operations Director', '+353 1 437 2290', 'inactive', 2),
]

export const PIPELINE = 'pip_sales'
const NOW = '2026-01-15T12:00:00.000Z'

export const pipeline = {
  id: PIPELINE,
  name: 'Sales',
  description: 'Main sales pipeline',
  color: 'bg-blue-500',
  icon: 'TrendingUp',
  template: 'sales',
  isDefault: true,
  isArchived: false,
  createdAt: NOW,
  updatedAt: NOW,
}

// A new pipeline's stages, with the probabilities weldcrm/sales-pipeline.md lists.
export const stages = [
  ['lead', 'Lead', 10, '#94a3b8'],
  ['qualified', 'Qualified', 25, '#3b82f6'],
  ['proposal', 'Proposal', 50, '#8b5cf6'],
  ['negotiation', 'Negotiation', 75, '#f59e0b'],
  ['won', 'Won', 100, '#10b981'],
  ['lost', 'Lost', 0, '#ef4444'],
].map(([key, name, probability, color], position) => ({
  id: `stg_${key}`,
  name,
  color,
  probability,
  pipeline: PIPELINE,
  position,
  isDefault: position === 0,
  isWon: key === 'won',
  isLost: key === 'lost',
  createdAt: NOW,
  updatedAt: NOW,
}))

export const lists = [
  ['lst_key', 'Key accounts', 'company', 'bg-amber-500', 'Star', 12],
  ['lst_events', 'Event contacts', 'person', 'bg-emerald-500', 'Users', 28],
  ['lst_newsletter', 'Newsletter', 'person', 'bg-violet-500', 'Mail', 140],
].map(([id, name, kind, color, icon, memberCount]) => ({
  id, name, description: null, color, icon, kind, type: 'static', memberCount, createdAt: NOW, updatedAt: NOW,
}))

export const members = [
  ['alex', 'Alex Morgan', 'OWNER'],
  ['priya', 'Priya Shah', 'ADMIN'],
  ['tom', 'Tom Jansen', 'MEMBER'],
].map(([key, name, role]) => ({
  id: `mem_${key}`, userId: `user_${key}`, name, email: `${key}@acme.example`, picture: null, role, status: 'active',
}))

// The sidebar's lists and pipeline, and the workspace's members for the owner pickers.
export const sharedRoutes = [
  ['GET /api/lists', () => list(lists)],
  ['GET /api/pipelines', () => list([pipeline])],
  [`GET /api/pipelines/${PIPELINE}`, () => ({ data: pipeline })],
  ['GET /api/pipeline-stages', () => list(stages)],
  ['GET /api/team-members', () => list(members)],
  ['GET /api/people', () => list(people)],
]
