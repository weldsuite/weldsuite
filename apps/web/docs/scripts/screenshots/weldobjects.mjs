// WeldObjects: a custom object, Machines, with its record list (weldobjects/index.md) and one
// record's page (weldobjects/records.md). The examples in those pages use Machines too.
// Records live at /objects/<slug>, so the mirror is src/routes/preview/objects/.
import { daysAgo, fixtures, moduleShot } from './shot.mjs'

/** An ISO date (`2026-12-15`) `d` days from today; negative is in the past. */
const day = (d) => {
  const date = new Date()
  date.setUTCDate(date.getUTCDate() + d)
  return date.toISOString().slice(0, 10)
}

const ENTITY_KEY = 'co_machines'

const machines = {
  id: 'cobj_mj4k2x9a7f3kq2wd',
  slug: 'machines',
  entityKey: ENTITY_KEY,
  labelSingular: 'Machine',
  labelPlural: 'Machines',
  description: 'The workshop machines at our studios, with their service dates.',
  icon: 'Wrench',
  color: null,
  status: 'active',
  titleFieldId: 'cf_name',
  enableEvents: true,
  enableSearch: true,
  enableAgentTools: false,
  enableExternalApi: false,
  listConfig: {},
  sortOrder: 0,
  recordCount: 10,
  fieldCount: 7,
}

const field = (n, slug, name, fieldType, extra = {}) => ({
  id: `cf_${slug}`,
  entityType: ENTITY_KEY,
  name,
  slug,
  description: null,
  fieldType,
  options: null,
  config: null,
  required: false,
  sortOrder: n,
  group: null,
  createdAt: daysAgo(90),
  updatedAt: daysAgo(90),
  ...extra,
})

/** Select options whose stored value is their label (the record page shows the stored value). */
const options = (...labels) => labels.map((label) => ({ label, value: label }))
const SERVICE = 'Service and warranty'

const fields = [
  field(1, 'serial_number', 'Serial number', 'text', { required: true }),
  field(2, 'model', 'Model', 'text'),
  field(3, 'status', 'Status', 'single_select', { options: options('In use', 'Maintenance', 'Out of service') }),
  field(4, 'location', 'Location', 'single_select', {
    options: options('Amsterdam studio', 'Rotterdam workshop', 'Utrecht storage'),
  }),
  field(5, 'purchase_date', 'Purchase date', 'date', { group: SERVICE }),
  field(6, 'next_service', 'Next service', 'date', { group: SERVICE }),
  field(7, 'in_warranty', 'In warranty', 'boolean', { group: SERVICE }),
]

const record = (n, title, serial, model, status, location, purchased, nextService, warranty) => ({
  id: `rec_${n}`,
  objectId: machines.id,
  entityKey: ENTITY_KEY,
  title,
  ownerId: 'user_alex',
  createdAt: daysAgo(80 - n),
  updatedAt: daysAgo(n),
  createdBy: 'user_alex',
  updatedBy: 'user_alex',
  fields: {
    serial_number: serial,
    model,
    status,
    location,
    purchase_date: purchased,
    next_service: day(nextService),
    in_warranty: warranty,
  },
})

const records = [
  record(1, 'Laser cutter', 'LC-2023-00871', 'Beamline 60W', 'In use', 'Amsterdam studio', '2023-03-14', 21, true),
  record(2, '3D printer, large', 'P3D-24-1142', 'Layerworks XL', 'In use', 'Amsterdam studio', '2024-02-05', 9, true),
  record(3, '3D printer, small', 'P3D-22-0377', 'Layerworks Mini', 'Maintenance', 'Rotterdam workshop', '2022-06-20', 2, false),
  record(4, 'CNC router', 'CNC-21-5530', 'Millform 1325', 'In use', 'Rotterdam workshop', '2021-11-08', 34, false),
  record(5, 'Large-format plotter', 'PLT-23-2209', 'Wideline 44', 'In use', 'Amsterdam studio', '2023-09-01', 58, true),
  record(6, 'Vinyl cutter', 'VC-20-0912', 'Cutmaster 130', 'Out of service', 'Utrecht storage', '2020-04-17', -12, false),
  record(7, 'Risograph printer', 'RSO-22-4410', 'Duplo RS4', 'In use', 'Rotterdam workshop', '2022-10-03', 76, false),
  record(8, 'Heat press', 'HP-24-0045', 'Thermoflat 40', 'In use', 'Amsterdam studio', '2024-07-22', 112, true),
  record(9, 'Bandsaw', 'BS-19-7781', 'Steelcut 350', 'Maintenance', 'Rotterdam workshop', '2019-05-30', 5, false),
  record(10, 'Spray booth', 'SB-21-3320', 'Cleanair 2000', 'In use', 'Utrecht storage', '2021-03-12', 47, false),
]

/** The linked records of the laser cutter: its supplier (a company) and the projects it is booked for. */
const related = (id, entityType, title, href) => ({ id, entityType, title, href, relationId: `rel_${id}` })
const panels = [
  {
    linkId: 'lnk_supplier',
    linkSlug: 'supplier',
    label: 'Supplier',
    cardinality: 'many_to_one',
    targetEntityKey: 'company',
    records: [related('comp_beamline', 'company', 'Beamline Systems B.V.', '/weldcrm/companies/comp_beamline')],
  },
  {
    linkId: 'lnk_projects',
    linkSlug: 'projects',
    label: 'Projects',
    cardinality: 'many_to_many',
    targetEntityKey: 'project',
    records: [
      related('prj_windows', 'project', 'Spring window displays', '/weldflow/project/prj_windows'),
      related('prj_signage', 'project', 'Museum wayfinding signage', '/weldflow/project/prj_signage'),
      related('prj_awards', 'project', 'Design awards trophies', '/weldflow/project/prj_awards'),
    ],
  },
  {
    linkId: 'lnk_tickets',
    linkSlug: 'service_tickets',
    label: 'Service tickets',
    cardinality: 'one_to_many',
    targetEntityKey: 'ticket',
    records: [],
  },
]

const mockRoutes = fixtures([
  ['GET /api/custom-objects', () => ({ data: [machines], pagination: { totalCount: 1, hasMore: false, cursor: null } })],
  ['GET /api/custom-fields', () => ({ data: fields })],
  [
    /^GET \/api\/objects\/machines\/records$/,
    () => ({ data: records, pagination: { totalCount: records.length, hasMore: false, cursor: null } }),
  ],
  [/^GET \/api\/objects\/machines\/records\/[^/]+\/links$/, () => ({ data: panels })],
  [
    /^GET \/api\/objects\/machines\/records\/[^/]+$/,
    ({ url }) => {
      const found = records.find((r) => r.id === url.pathname.split('/').at(-1))
      return found ? { data: found } : { status: 404, body: { error: { code: 'not_found', message: 'Not found' } } }
    },
  ],
])

// The object builder (weldobjects/create-an-object.md), in the Settings mirror: Machines as a
// draft with its fields added, before it is activated.
const link = (slug, targetEntityKey, cardinality, sourceLabel, targetLabel, onDelete, n) => ({
  id: `lnk_${slug}`,
  slug,
  sourceEntityKey: ENTITY_KEY,
  targetEntityKey,
  cardinality,
  sourceLabel,
  targetLabel,
  onDelete,
  required: false,
  sortOrder: n,
})

const builderRoutes = fixtures([
  ['GET /api/dashboard/installed-apps', () => ({ data: ['weldcrm', 'welddesk', 'weldmail', 'weldflow', 'weldchat', 'weldcalendar', 'welddrive'] })],
  ['GET /api/custom-objects/cobj_mj4k2x9a7f3kq2wd', () => ({ data: { ...machines, status: 'draft', recordCount: 0 } })],
  [
    'GET /api/custom-objects/cobj_mj4k2x9a7f3kq2wd/links',
    () => ({
      data: [
        link('supplier', 'company', 'many_to_one', 'Supplier', 'Machines', 'set_null', 1),
        link('projects', 'project', 'many_to_many', 'Projects', 'Machines', 'set_null', 2),
        link('service_tickets', 'ticket', 'one_to_many', 'Service tickets', 'Machine', 'set_null', 3),
      ],
    }),
  ],
  ['GET /api/custom-objects/link-targets', () => ({ data: [] })],
  ['GET /api/custom-fields', () => ({ data: fields })],
])

export default [
  moduleShot('weldobjects-machines.png', '/objects/machines', 'text=Laser cutter', { mockRoutes }),
  moduleShot('weldobjects-record.png', '/objects/machines/rec_1', 'text=Beamline Systems B.V.', { mockRoutes }),
  // The Settings shell (`app/preview/settings/`) marks its frame `data-video-frame`.
  moduleShot('weldobjects-builder.png', '/settings/custom-objects/cobj_mj4k2x9a7f3kq2wd', 'text=Next service', {
    selector: '[data-video-frame]',
    mockRoutes: builderRoutes,
  }),
]
