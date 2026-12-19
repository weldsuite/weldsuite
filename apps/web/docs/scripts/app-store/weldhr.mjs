// WeldHR's App Store images: Velvoort's 46 people. The HR overview, the
// employee list, one employee's record, and payroll. Data from `./company.mjs`;
// the employees beyond the workspace members (the workshop, the warehouse) are
// added here.
import { COMPANY, TEAM } from './company.mjs'
import { appShot, daysAgo, list, velvoort } from './shot.mjs'
import { VELVOORT_ENTITY } from './weldbooks.mjs'

const ENTITY_ID = VELVOORT_ENTITY.id

/** An ISO date (`2026-12-15`) `d` days from today; negative is in the past. */
const day = (d) => {
  const date = new Date()
  date.setUTCDate(date.getUTCDate() + d)
  return date.toISOString().slice(0, 10)
}

const myAccess = { entityId: ENTITY_ID, source: 'owner', roleId: null, roleName: null, permissions: ['*'], denies: [], isOwner: true }

const departments = [
  ['dep_mgmt', 'Management', '#0f766e'],
  ['dep_sales', 'Sales', '#1d4ed8'],
  ['dep_care', 'Customer care', '#be185d'],
  ['dep_eng', 'Engineering', '#7c3aed'],
  ['dep_product', 'Product', '#c026d3'],
  ['dep_mkt', 'Marketing', '#ea580c'],
  ['dep_ops', 'Operations', '#4d7c0f'],
  ['dep_fin', 'Finance', '#b45309'],
  ['dep_people', 'People', '#9333ea'],
  ['dep_assembly', 'Assembly', '#0369a1'],
  ['dep_warehouse', 'Warehouse', '#64748b'],
].map(([id, name, color]) => ({
  id,
  name,
  color,
  description: null,
  parentId: null,
  headEmployeeId: null,
  employeeCount: 0,
  createdAt: daysAgo(900),
  updatedAt: daysAgo(60),
}))
const departmentByName = Object.fromEntries(departments.map((d) => [d.name, d]))

// The workspace members' departments, as HR files them.
const MEMBER_DEPARTMENT = { 'Customer care': 'Customer care', People: 'People' }

/**
 * Everyone at Velvoort: `[first, last, job title, department, manager's first name, start date, extra]`.
 * The first fourteen are the workspace members of `company.mjs`.
 */
const STAFF = [
  ...TEAM.map((m) => [m.first, m.last, m.title, MEMBER_DEPARTMENT[m.department] ?? m.department, null, null, { userId: m.id, email: m.email }]),
  ['Jeroen', 'Velthuis', 'COO & co-founder', 'Management', 'Sanne', '2018-03-01'],
  ['Clara', 'Weiß', 'Dealer Account Manager, DACH', 'Sales', 'Joris', '2023-04-03'],
  ['Hugo', 'Lefèvre', 'Dealer Account Manager, France', 'Sales', 'Joris', '2024-02-12'],
  ['Wouter', 'Smits', 'Service Technician', 'Customer care', 'Amira', '2022-08-15'],
  ['Merel', 'Visscher', 'Support Agent', 'Customer care', 'Amira', day(33), { status: 'onboarding' }],
  ['Lieke', 'Brouwer', 'Support Agent', 'Customer care', 'Amira', '2023-01-09', { status: 'on_leave' }],
  ['Elif', 'Demir', 'Embedded Engineer', 'Engineering', 'Lukas', '2022-05-02'],
  ['Sander', 'Wijnen', 'Mechanical Engineer', 'Engineering', 'Lukas', '2021-09-06'],
  ['Kim', 'Nguyen', 'Test Engineer', 'Engineering', 'Lukas', '2024-06-03'],
  ['Thijs', 'Verbeek', 'Industrial Designer', 'Product', 'Chloé', '2023-03-13'],
  ['Roos', 'Hendriks', 'Content Marketer', 'Marketing', 'Inés', '2024-09-02', { employmentType: 'part_time', weeklyHours: 32 }],
  ['Max', 'Vogel', 'Marketing Intern', 'Marketing', 'Inés', day(20), { status: 'onboarding', employmentType: 'intern', weeklyHours: 32 }],
  ['Anouk', 'Peters', 'Purchasing Manager', 'Operations', 'Pieter', '2020-11-02'],
  ['Gerrit', 'Wolters', 'Production Planner', 'Operations', 'Pieter', '2021-02-15'],
  ['Sara', 'Lindholm', 'Financial Controller', 'Finance', 'Femke', '2022-10-03'],
  ['Rik', 'Jonker', 'Bookkeeper', 'Finance', 'Femke', '2023-07-10', { employmentType: 'part_time', weeklyHours: 24 }],
  ['Julia', 'Meijer', 'Office Assistant', 'People', 'Noor', '2024-03-04', { employmentType: 'part_time', weeklyHours: 24 }],
  ['Bas', 'Verhoeven', 'Assembly Lead', 'Assembly', 'Pieter', '2019-01-07'],
  ['Kees', 'Dijkstra', 'Bike Assembler', 'Assembly', 'Bas', '2019-04-01'],
  ['Fatima', 'El Amrani', 'Bike Assembler', 'Assembly', 'Bas', '2020-06-15'],
  ['Ruud', 'Schouten', 'Wheel Builder', 'Assembly', 'Bas', '2019-09-02'],
  ['Mila', 'Kowalska', 'Bike Assembler', 'Assembly', 'Bas', '2021-03-01'],
  ['Dennis', 'Prins', 'Quality Inspector', 'Assembly', 'Bas', '2020-01-13'],
  ['Yusuf', 'Kaya', 'Bike Assembler', 'Assembly', 'Bas', '2022-02-07'],
  ['Lars', 'Mertens', 'Battery Technician', 'Assembly', 'Bas', '2021-11-01'],
  ['Olu', 'Adeyemi', 'Bike Assembler', 'Assembly', 'Bas', '2024-01-08'],
  ['Hanna', 'Vermeulen', 'Paint & Finish Specialist', 'Assembly', 'Bas', '2022-09-05'],
  ['Jesse', 'Bosman', 'Bike Assembler', 'Assembly', 'Bas', day(12), { status: 'onboarding' }],
  ['Ilse', 'Kramer', 'Bike Assembler', 'Assembly', 'Bas', day(26), { status: 'onboarding' }],
  ['Marco', 'van Leeuwen', 'Warehouse Lead', 'Warehouse', 'Pieter', '2019-05-06'],
  ['Sven', 'Koster', 'Warehouse Operative', 'Warehouse', 'Marco', '2021-07-12'],
  ['Nadia', 'Benali', 'Logistics Planner', 'Warehouse', 'Marco', '2022-04-19'],
]

/** Who the workspace members report to, and since when they work at Velvoort. */
const MEMBER_HR = {
  usr_sanne: [null, '2018-03-01'],
  usr_joris: ['Sanne', '2019-02-01'],
  usr_amira: ['Jeroen', '2019-10-01'],
  usr_lukas: ['Jeroen', '2018-09-03'],
  usr_ines: ['Sanne', '2021-01-11'],
  usr_pieter: ['Jeroen', '2019-03-04'],
  usr_femke: ['Sanne', '2020-04-01'],
  usr_tomasz: ['Lukas', '2022-01-17'],
  usr_chloe: ['Jeroen', '2021-06-07'],
  usr_ravi: ['Lukas', '2023-02-06'],
  usr_noor: ['Sanne', '2020-09-01'],
  usr_erik: ['Joris', '2022-11-14'],
  usr_giulia: ['Amira', '2023-09-04'],
  usr_mehmet: ['Amira', '2020-03-02'],
}

const ascii = (s) => s.toLowerCase().normalize('NFD').replace(/[^a-z]/g, '')

export const employees = STAFF.map(([firstName, lastName, jobTitle, department, , startDate, extra = {}], i) => {
  const member = extra.userId ? TEAM.find((m) => m.id === extra.userId) : null
  const [managerFirst, memberStart] = member ? MEMBER_HR[member.id] : [STAFF[i][4], startDate]
  const dep = departmentByName[department]
  return {
    id: `emp_${String(i + 1).padStart(2, '0')}`,
    employeeNumber: `VV${String(1000 + i * 7 + 3)}`,
    firstName,
    lastName,
    preferredName: null,
    displayName: `${firstName} ${lastName}`,
    email: `${ascii(firstName)}@${COMPANY.domain}`,
    phone: `+31 6 ${String(2140 + i * 37).slice(0, 4)} ${String(5000 + i * 113).slice(0, 4)}`,
    avatarUrl: null,
    pronouns: null,
    jobTitle,
    departmentId: dep.id,
    departmentName: dep.name,
    managerId: null,
    managerName: null,
    _managerFirst: managerFirst,
    legalEntityId: ENTITY_ID,
    legalEntityName: VELVOORT_ENTITY.name,
    userId: `usr_hr_${i + 1}`,
    employmentType: 'full_time',
    status: 'active',
    startDate: memberStart,
    endDate: null,
    probationEndDate: null,
    location: 'Utrecht',
    timezone: 'Europe/Amsterdam',
    weeklyHours: 40,
    workLocationIds: null,
    customFields: null,
    hasSensitive: true,
    createdBy: 'usr_noor',
    createdAt: daysAgo(400 - i * 5),
    updatedAt: daysAgo(3 + (i % 17)),
    clients: [],
    ...extra,
  }
})
for (const e of employees) {
  const manager = e._managerFirst ? employees.find((m) => m.firstName === e._managerFirst) : null
  e.managerId = manager?.id ?? null
  e.managerName = manager?.displayName ?? null
  delete e._managerFirst
}
for (const d of departments) d.employeeCount = employees.filter((e) => e.departmentId === d.id).length

const byName = (name) => employees.find((e) => e.displayName === name)

// ---------------------------------------------------------------------------
// The HR overview
// ---------------------------------------------------------------------------

const onLeave = [
  ['Lieke Brouwer', 'Parental leave', 64],
  ['Mila Kowalska', 'Holiday', 4],
  ['Ravi Menon', 'Holiday', 2],
  ['Sander Wijnen', 'Sick leave', 1],
  ['Roos Hendriks', 'Holiday', 8],
].map(([name, leaveTypeName, until]) => ({ employeeId: byName(name).id, employeeName: name, leaveTypeName, endDate: day(until) }))

const dashboard = {
  headcount: { total: employees.length, byStatus: { active: 41, on_leave: 1, onboarding: 4 } },
  today: { date: day(0), clockedIn: 37, byStatus: { present: 31, remote: 6 }, onLeave },
  lifecycle: {
    openTasks: 14,
    overdueTasks: 1,
    upcomingStarts: ['Jesse Bosman', 'Max Vogel', 'Ilse Kramer', 'Merel Visscher'].map((name) => {
      const e = byName(name)
      return { id: e.id, displayName: e.displayName, jobTitle: e.jobTitle, startDate: e.startDate, status: e.status }
    }),
  },
  pendingLeaveRequests: 6,
  coachingFollowUpsDue: 2,
  evaluations: { averageScore90d: null, recent: [] },
  clients: [],
}

const me = {
  employee: {
    ...byName('Sanne de Wit'),
    manager: null,
  },
  features: { selfClockIn: true, clockInRequiresLocation: false, leaveRequests: true, declarations: true },
}

// ---------------------------------------------------------------------------
// One employee opened: the assembly lead
// ---------------------------------------------------------------------------

const OPENED = byName('Pieter Hoekstra')
OPENED.pronouns = 'he/him'

/** An employee as the detail read returns it, with the people who report to them. */
const employeeDetail = (employee) => ({
  ...employee,
  directReports: employees
    .filter((e) => e.managerId === employee.id)
    .map((e) => ({ id: e.id, displayName: e.displayName, jobTitle: e.jobTitle, avatarUrl: null, status: e.status })),
})

// ---------------------------------------------------------------------------
// Leave: the marketing manager's year
// ---------------------------------------------------------------------------

const LEAVE_OF = byName('Inés Morales')

/** The ISO date of weekday `dow` (0 = Monday) in the week `weeks` from this one. */
const weekday = (weeks, dow) => {
  const date = new Date()
  const monday = (date.getUTCDay() + 6) % 7
  date.setUTCDate(date.getUTCDate() - monday + weeks * 7 + dow)
  return date.toISOString().slice(0, 10)
}

const LEAVE_TYPES = {
  holiday: ['lt_holiday', 'Holiday', '#0ea5e9'],
  extra: ['lt_extra', 'Extra holiday', '#14b8a6'],
  special: ['lt_special', 'Special leave', '#a855f7'],
  overtime: ['lt_overtime', 'Overtime off', '#f59e0b'],
}

const leaveBalances = [
  ['holiday', 20, 16, 0],
  ['extra', 6, 3, 2],
  ['special', null, 1, 0],
  ['overtime', 4, 1, 0],
].map(([key, allowance, used, pending]) => {
  const [leaveTypeId, name, color] = LEAVE_TYPES[key]
  return {
    leaveTypeId,
    name,
    color,
    isPaid: true,
    overAllowance: 'block',
    allowance,
    fullAllowance: allowance,
    prorated: false,
    used,
    pending,
    remaining: allowance === null ? null : allowance - used - pending,
  }
})

const leaveRequests = [
  ['extra', [1, 0], [1, 1], 2, 'pending', 'Family visiting from Madrid'],
  ['holiday', [-3, 4], [-3, 4], 1, 'approved', null],
  ['overtime', [-5, 0], [-5, 0], 1, 'approved', 'Hours from the Eurobike trade fair'],
  ['holiday', [-9, 0], [-9, 4], 5, 'approved', 'Autumn break'],
  ['extra', [-12, 2], [-12, 3], 2, 'rejected', null, 'That is the roadshow week in Munich; could you pick the week after?'],
  ['special', [-16, 4], [-16, 4], 1, 'approved', 'Moving house'],
  ['holiday', [-22, 0], [-21, 4], 10, 'approved', 'Summer holiday'],
  ['extra', [-27, 0], [-27, 0], 1, 'approved', null],
  ['extra', [-34, 3], [-34, 4], 2, 'approved', null],
].map(([key, from, to, days, status, reason, reviewNote = null], i) => {
  const [leaveTypeId, leaveTypeName, leaveTypeColor] = LEAVE_TYPES[key]
  const startDate = weekday(...from)
  return {
    id: `lr_${i + 1}`,
    employeeId: LEAVE_OF.id,
    employeeName: LEAVE_OF.displayName,
    leaveTypeId,
    leaveTypeName,
    leaveTypeColor,
    startDate,
    endDate: weekday(...to),
    days,
    reason,
    status,
    requestedBy: LEAVE_OF.userId,
    reviewedBy: status === 'pending' ? null : 'usr_sanne',
    reviewedByName: status === 'pending' ? null : 'Sanne de Wit',
    reviewedAt: status === 'pending' ? null : `${startDate}T09:00:00.000Z`,
    reviewNote,
    createdAt: daysAgo(Math.max(1, 20 - i)),
  }
})

// ---------------------------------------------------------------------------
// Payroll: monthly salaries for the office, four-weekly pay for the workshop
// ---------------------------------------------------------------------------

/** The month `offset` months from this one: its first and last day, and the 25th as pay day. */
const month = (offset) => {
  const now = new Date()
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1))
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset + 1, 0))
  const pay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 23))
  const iso = (d) => d.toISOString().slice(0, 10)
  return { start: iso(start), end: iso(end), payDate: iso(pay), taxYear: start.getUTCFullYear(), periodNumber: start.getUTCMonth() + 1 }
}

/** The four-week period `offset` periods from the current one (periods start on Mondays). */
const fourWeeks = (offset) => {
  const start = weekday(-2 + offset * 4, 0)
  const end = weekday(1 + offset * 4, 6)
  const payDate = weekday(1 + offset * 4, 3)
  const taxYear = Number(start.slice(0, 4))
  const jan1 = Date.UTC(taxYear, 0, 1)
  const periodNumber = Math.min(13, Math.floor((Date.parse(start) - jan1) / (28 * 86400000)) + 1)
  return { start, end, payDate, taxYear, periodNumber }
}

const EMPLOYER = { id: 'pemp_velvoort', name: VELVOORT_ENTITY.name }
const SCHEDULES = {
  monthly: { id: 'psch_monthly', name: 'Monthly salaries', frequency: 'monthly', periodsPerYear: 12, employees: 26 },
  workshop: { id: 'psch_workshop', name: 'Workshop, four-weekly', frequency: 'four_weekly', periodsPerYear: 13, employees: 16 },
}

const cents = (euros) => Math.round(euros * 100)

const payRun = (id, scheduleKey, period, status, net, extra = {}) => {
  const schedule = SCHEDULES[scheduleKey]
  const gross = net / 0.69
  const employeeTaxes = gross * 0.27
  const employerTaxes = gross * 0.2
  return {
    id,
    employerId: EMPLOYER.id,
    employerName: EMPLOYER.name,
    payScheduleId: schedule.id,
    payScheduleName: schedule.name,
    country: 'NL',
    currency: 'EUR',
    kind: 'regular',
    correctsRunId: null,
    periodStart: period.start,
    periodEnd: period.end,
    payDate: period.payDate,
    taxYear: period.taxYear,
    periodNumber: period.periodNumber,
    status,
    employeeCount: schedule.employees,
    totals: {
      grossCents: cents(gross),
      netCents: cents(net),
      employeeTaxesCents: cents(employeeTaxes),
      employeeDeductionsCents: cents(gross - net - employeeTaxes),
      employerTaxesCents: cents(employerTaxes),
      reimbursementsCents: cents(scheduleKey === 'monthly' ? 2180 : 960),
      employerCostCents: cents(gross + employerTaxes),
    },
    issues: [],
    errorCount: 0,
    warningCount: 0,
    notes: null,
    preparedBy: 'usr_noor',
    preparedByName: 'Noor Bakker',
    calculatedAt: `${period.payDate}T08:30:00.000Z`,
    calculatedByName: 'Noor Bakker',
    approvedAt: status === 'paid' || status === 'approved' ? `${period.payDate}T10:00:00.000Z` : null,
    approvedByName: status === 'paid' || status === 'approved' ? 'Femke Jansen' : null,
    paidAt: status === 'paid' ? `${period.payDate}T12:00:00.000Z` : null,
    journalStatus: status === 'paid' ? 'posted' : 'not_linked',
    journalEntryId: null,
    journalError: null,
    journalReason: null,
    createdAt: `${period.start}T09:00:00.000Z`,
    updatedAt: `${period.payDate}T12:00:00.000Z`,
    ...extra,
  }
}

const recentRuns = [
  payRun('prun_m0', 'monthly', month(0), 'calculated', 84216.4),
  payRun('prun_w0', 'workshop', fourWeeks(0), 'approved', 43918.75),
  payRun('prun_bonus', 'monthly', { ...month(0), payDate: month(0).payDate }, 'draft', 18650, { kind: 'off_cycle', employeeCount: 42, notes: 'Year-end bonus' }),
  payRun('prun_m1', 'monthly', month(-1), 'paid', 83904.12),
  payRun('prun_w1', 'workshop', fourWeeks(-1), 'paid', 44102.3),
  payRun('prun_m2', 'monthly', month(-2), 'paid', 83611.85),
  payRun('prun_w2', 'workshop', fourWeeks(-2), 'paid', 43760.9),
  payRun('prun_m3', 'monthly', month(-3), 'paid', 82975.4),
]

const upcoming = [
  ['monthly', month(0), 'prun_m0', 'calculated'],
  ['workshop', fourWeeks(0), 'prun_w0', 'approved'],
].map(([key, period, runId, runStatus]) => {
  const schedule = SCHEDULES[key]
  return {
    scheduleId: schedule.id,
    scheduleName: schedule.name,
    employerId: EMPLOYER.id,
    employerName: EMPLOYER.name,
    country: 'NL',
    period: { ...period, frequency: schedule.frequency, periodsPerYear: schedule.periodsPerYear },
    runId,
    runStatus,
  }
})

const filing = (id, period, dueDate, status, amountDue, paymentReference) => ({
  id,
  employerId: EMPLOYER.id,
  employerName: EMPLOYER.name,
  country: 'NL',
  kind: 'nl_loonaangifte',
  state: null,
  taxYear: period.taxYear,
  period: period.periodNumber,
  periodStart: period.start,
  periodEnd: period.end,
  dueDate,
  status,
  version: 1,
  summary: {},
  amountDue,
  currency: 'EUR',
  issues: [],
  paymentReference,
  fileName: null,
  generatedAt: null,
  channel: null,
  externalReference: null,
  submittedAt: null,
  history: [],
  canSubmit: true,
})

const filingsDue = [
  filing('pfil_1', month(-1), month(0).end, 'ready', '61482.37', '1862 4103 9L01 1126'),
  filing('pfil_2', month(0), month(1).end, 'open', '61904.80', null),
]

const payrollOverview = {
  employers: [{ id: EMPLOYER.id, name: EMPLOYER.name, country: 'NL', employeeCount: 42, issues: [] }],
  setup: { hasEmployer: true, hasSchedule: true, employeesOnPayroll: 42, employeesNotReady: 0 },
  upcoming,
  recentRuns,
  filingsDue,
}

const handlers = [
  [/^GET \/api\/legal-entities$/, () => ({ data: [VELVOORT_ENTITY] })],
  [/^GET \/api\/legal-entities\/[^/]+\/my-access$/, () => ({ data: myAccess })],
  ['GET /api/weldhr/me', () => ({ data: me })],
  ['GET /api/weldhr/dashboard', () => ({ data: dashboard })],
  ['GET /api/weldhr/departments', () => ({ data: departments })],
  [/^GET \/api\/weldhr\/employees\/[^/]+$/, ({ url }) => ({ data: employeeDetail(employees.find((e) => url.pathname.endsWith(`/${e.id}`))) })],
  [/^GET \/api\/weldhr\/leave-allowances\/balances\/[^/]+$/, () => ({ data: leaveBalances })],
  ['GET /api/weldhr/leave-requests', () => ({ data: leaveRequests })],
  ['GET /api/weldhr/payroll/overview', () => ({ data: payrollOverview })],
  [
    'GET /api/weldhr/employees',
    ({ url }) => {
      const dep = url.searchParams.get('departmentId')
      const rows = dep ? employees.filter((e) => e.departmentId === dep) : employees
      return list(rows)
    },
  ],
]

/** Parks the mouse on the empty part of the top bar, so no row shows its hover state. */
const restMouse = async (page) => page.mouse.move(700, 30)

/** Opens an employee's panel from the list by clicking the name. */
const openEmployee = (name) => async (page) => {
  await page.locator('span.truncate.font-medium', { hasText: new RegExp(`^${name}$`) }).first().click({ force: true })
  await page.getByRole('button', { name: /full ?screen|expand/i }).first().waitFor()
  await page.waitForTimeout(800)
}

export default [
  appShot('weldhr', 1, "Velvoort's 46 employees with their job, department, manager and start date", '/weldhr/employees', 'text=Jesse Bosman', {
    mockRoutes: velvoort(handlers),
    steps: restMouse,
  }),
  appShot('weldhr', 2, "The operations manager's record, open next to the employee list", '/weldhr/employees', `text=${OPENED.displayName}`, {
    mockRoutes: velvoort(handlers),
    steps: async (page) => {
      await openEmployee(OPENED.displayName)(page)
      await page.waitForTimeout(600)
      await restMouse(page)
    },
  }),
  appShot('weldhr', 3, "One employee's leave: what is left this year, and every request with its status", '/weldhr/employees', `text=${LEAVE_OF.displayName}`, {
    mockRoutes: velvoort(handlers),
    steps: async (page) => {
      await openEmployee(LEAVE_OF.displayName)(page)
      await page.getByRole('button', { name: /full ?screen|expand/i }).first().click()
      await page.getByRole('tab', { name: 'Leave' }).first().click()
      await page.getByText('Holiday', { exact: true }).first().waitFor()
      await page.waitForTimeout(600)
      await restMouse(page)
    },
  }),
  appShot('weldhr', 4, "Payroll: this month's salary run, the workshop's four-weekly pay and the payroll tax returns due", '/weldhr/payroll', 'text=Monthly salaries', {
    mockRoutes: velvoort(handlers),
    steps: restMouse,
  }),
]
