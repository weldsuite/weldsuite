// WeldHR: the dashboard (weldhr/index.md) and the employee list (weldhr/employees.md),
// for the Dutch legal entity Acme Studio B.V.
import { daysAgo, fixtures, moduleShot } from './shot.mjs'

const ENTITY_ID = 'le_acme_nl'

/** An ISO date (`2026-12-15`) `d` days from today; negative is in the past. */
const day = (d) => {
  const date = new Date()
  date.setUTCDate(date.getUTCDate() + d)
  return date.toISOString().slice(0, 10)
}

const entity = {
  id: ENTITY_ID,
  name: 'Acme Studio B.V.',
  legalName: 'Acme Studio B.V.',
  dba: null,
  entityType: 'bv',
  jurisdictionCode: 'NL',
  baseCurrency: 'EUR',
  locale: 'nl-NL',
  timezone: 'Europe/Amsterdam',
  address: { line1: 'Keizersgracht', houseNumber: '214', city: 'Amsterdam', postalCode: '1016 DZ', country: 'NL' },
  contact: { email: 'hr@acme.example' },
  branding: null,
  fiscalYearStart: 1,
  fiscalYearConfig: null,
  taxClassification: null,
  isDefault: true,
  isActive: true,
  accessRestricted: false,
  enabledApps: ['weldbooks', 'weldhr'],
  createdAt: daysAgo(400),
  updatedAt: daysAgo(3),
}

const myAccess = {
  entityId: ENTITY_ID,
  source: 'owner',
  roleId: null,
  roleName: null,
  permissions: ['*'],
  denies: [],
  isOwner: true,
}

const departments = [
  { id: 'dep_mgmt', name: 'Management', color: '#6366f1' },
  { id: 'dep_eng', name: 'Engineering', color: '#0ea5e9' },
  { id: 'dep_design', name: 'Design', color: '#ec4899' },
  { id: 'dep_fin', name: 'Finance', color: '#10b981' },
  { id: 'dep_mkt', name: 'Marketing', color: '#f59e0b' },
  { id: 'dep_ops', name: 'Operations', color: '#64748b' },
].map((d) => ({ description: null, parentId: null, headEmployeeId: null, createdAt: daysAgo(400), updatedAt: daysAgo(40), employeeCount: 0, ...d }))
const departmentName = Object.fromEntries(departments.map((d) => [d.id, d.name]))

const emp = (n, firstName, lastName, jobTitle, departmentId, managerId, status, startDate, extra = {}) => ({
  id: `emp_${n}`,
  employeeNumber: `E${String(n).padStart(3, '0')}`,
  firstName,
  lastName,
  preferredName: null,
  displayName: `${firstName} ${lastName}`,
  email: `${firstName.toLowerCase().normalize('NFD').replace(/[^a-z]/g, '')}@acme.example`,
  phone: null,
  avatarUrl: null,
  pronouns: null,
  jobTitle,
  departmentId,
  departmentName: departmentName[departmentId] ?? null,
  managerId,
  managerName: null,
  legalEntityId: ENTITY_ID,
  legalEntityName: entity.name,
  userId: `user_${n}`,
  employmentType: 'full_time',
  status,
  startDate,
  endDate: null,
  probationEndDate: null,
  location: 'Amsterdam',
  timezone: 'Europe/Amsterdam',
  weeklyHours: 40,
  workLocationIds: null,
  customFields: null,
  hasSensitive: true,
  createdBy: 'user_1',
  createdAt: daysAgo(300),
  updatedAt: daysAgo(10),
  clients: [],
  ...extra,
})

const employees = [
  emp(1, 'Alex', 'Morgan', 'Managing Director', 'dep_mgmt', null, 'active', '2021-03-01'),
  emp(2, 'Sanne', 'de Vries', 'Head of Finance', 'dep_fin', 'emp_1', 'active', '2021-09-01'),
  emp(3, 'Jonas', 'Weber', 'Lead Developer', 'dep_eng', 'emp_1', 'active', '2022-01-10'),
  emp(4, 'Lucía', 'Fernández', 'Design Lead', 'dep_design', 'emp_1', 'active', '2022-04-04'),
  emp(5, 'Chloé', 'Martin', 'Marketing Manager', 'dep_mkt', 'emp_1', 'active', '2022-09-12'),
  emp(6, 'Pieter', 'Janssen', 'Backend Developer', 'dep_eng', 'emp_3', 'active', '2023-02-01'),
  emp(7, 'Amira', 'Haddad', 'Product Designer', 'dep_design', 'emp_4', 'active', '2023-06-19'),
  emp(8, 'Noah', 'Visser', 'Bookkeeper', 'dep_fin', 'emp_2', 'active', '2024-01-08', { employmentType: 'part_time', weeklyHours: 24 }),
  emp(9, 'Emma', 'Bakker', 'Office Manager', 'dep_ops', 'emp_2', 'active', '2024-05-13', { employmentType: 'part_time', weeklyHours: 32 }),
  emp(10, 'Mateo', 'Rossi', 'Frontend Developer', 'dep_eng', 'emp_3', 'on_leave', '2024-08-26'),
  emp(11, 'Yusuf', 'Demir', 'Junior Developer', 'dep_eng', 'emp_3', 'onboarding', day(13), { userId: null }),
  emp(12, 'Freya', 'Nilsson', 'Marketing Intern', 'dep_mkt', 'emp_5', 'onboarding', day(20), { employmentType: 'intern', weeklyHours: 32 }),
]
const byId = Object.fromEntries(employees.map((e) => [e.id, e]))
for (const e of employees) e.managerName = e.managerId ? byId[e.managerId].displayName : null
for (const d of departments) d.employeeCount = employees.filter((e) => e.departmentId === d.id).length

const field = (n, name, slug, fieldType, extra = {}) => ({
  id: `cfd_${n}`,
  name,
  slug,
  description: null,
  fieldType,
  options: null,
  config: {},
  required: false,
  group: null,
  sortOrder: n,
  archived: false,
  access: { manager: 'none', employee: 'none', others: 'none' },
  ...extra,
})
const option = (label) => ({ label, value: label.toLowerCase() })

const customFields = [
  field(1, 'Shirt size', 'shirt_size', 'single_select', {
    group: 'Clothing',
    options: ['S', 'M', 'L', 'XL'].map(option),
    access: { manager: 'view', employee: 'edit', others: 'none' },
  }),
  field(2, 'Shoe size', 'shoe_size', 'number', { group: 'Clothing', access: { manager: 'view', employee: 'edit', others: 'none' } }),
  field(3, 'Buddy', 'buddy', 'user_ref', { access: { manager: 'edit', employee: 'view', others: 'view' } }),
  field(4, 'Parking permit', 'parking_permit', 'file', { group: 'Office' }),
  field(5, 'Locker number', 'locker_number', 'text', { group: 'Office', archived: true }),
]

const customValues = {
  emp_1: { shirt_size: 'l', shoe_size: 44 },
  emp_2: { shirt_size: 'm', shoe_size: 39 },
  emp_3: { shirt_size: 'xl', shoe_size: 45 },
  emp_4: { shirt_size: 's', shoe_size: 37 },
  emp_10: { shirt_size: 'l', shoe_size: 43 },
}
for (const e of employees) e.customFields = customValues[e.id] ?? null

const dashboard = {
  headcount: { total: employees.length, byStatus: { active: 9, on_leave: 1, onboarding: 2 } },
  today: {
    date: day(0),
    clockedIn: 8,
    byStatus: { present: 6, remote: 2 },
    onLeave: [
      { employeeId: 'emp_10', employeeName: 'Mateo Rossi', leaveTypeName: 'Parental leave', endDate: day(54) },
      { employeeId: 'emp_9', employeeName: 'Emma Bakker', leaveTypeName: 'Holiday', endDate: day(3) },
    ],
  },
  lifecycle: {
    openTasks: 9,
    overdueTasks: 1,
    upcomingStarts: [
      { id: 'emp_11', displayName: 'Yusuf Demir', jobTitle: 'Junior Developer', startDate: day(13), status: 'onboarding' },
      { id: 'emp_12', displayName: 'Freya Nilsson', jobTitle: 'Marketing Intern', startDate: day(20), status: 'onboarding' },
    ],
  },
  pendingLeaveRequests: 3,
  coachingFollowUpsDue: 0,
  evaluations: { averageScore90d: null, recent: [] },
  clients: [],
}

const me = {
  employee: {
    id: 'emp_1',
    displayName: 'Alex Morgan',
    firstName: 'Alex',
    lastName: 'Morgan',
    email: 'alex@acme.example',
    phone: null,
    avatarUrl: null,
    jobTitle: 'Managing Director',
    employeeNumber: 'E001',
    status: 'active',
    employmentType: 'full_time',
    startDate: '2021-03-01',
    location: 'Amsterdam',
    departmentName: 'Management',
    manager: null,
    clients: [],
  },
  features: { selfClockIn: true, clockInRequiresLocation: false, leaveRequests: true, declarations: true },
}

const mockRoutes = fixtures([
  [/^GET \/api\/legal-entities$/, () => ({ data: [entity] })],
  [/^GET \/api\/legal-entities\/[^/]+\/my-access$/, () => ({ data: myAccess })],
  ['GET /api/weldhr/me', () => ({ data: me })],
  ['GET /api/weldhr/dashboard', () => ({ data: dashboard })],
  ['GET /api/weldhr/departments', () => ({ data: departments })],
  ['GET /api/weldhr/custom-fields', () => ({ data: customFields })],
  [/^GET \/api\/grid-views\/weldhr-employees$/, () => ({ data: { columnVisibility: { shirt_size: true }, columnWidths: {} } })],
  [
    'GET /api/weldhr/employees',
    ({ url }) => {
      const dep = url.searchParams.get('departmentId')
      const rows = dep ? employees.filter((e) => e.departmentId === dep) : employees
      return { data: rows, pagination: { totalCount: rows.length, hasMore: false, cursor: null } }
    },
  ],
])

export default [
  moduleShot('weldhr-dashboard.png', '/weldhr', 'text=Mateo Rossi', { mockRoutes }),
  moduleShot('weldhr-custom-fields.png', '/settings/apps/weldhr?tab=custom-fields', 'text=Shirt size', {
    // The Settings shell (`app/preview/settings/`) marks its frame `data-video-frame`.
    selector: '[data-video-frame]',
    mockRoutes,
  }),
  moduleShot('weldhr-employees.png', '/weldhr/employees', 'text=Sanne de Vries', { mockRoutes }),
]
