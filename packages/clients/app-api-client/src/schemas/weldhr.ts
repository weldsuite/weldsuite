/**
 * WeldHR request schemas — shared by app-api (validation) and the platform
 * (form typing). Zod 4.
 */

import { z } from 'zod';
import { selectOptionSchema } from './custom-fields';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');
const isoDateTime = z.string().datetime({ offset: true });
const id = z.string().min(1).max(30);
const shortText = (max: number) => z.string().trim().max(max);
const color = z.string().max(20).regex(/^#?[0-9a-zA-Z]{3,8}$/).nullable().optional();

export const hrEmploymentTypeSchema = z.enum(['full_time', 'part_time', 'contractor', 'intern', 'temporary']);
export const hrEmployeeStatusSchema = z.enum(['onboarding', 'active', 'on_leave', 'offboarding', 'terminated']);
export const hrChecklistKindSchema = z.enum(['onboarding', 'offboarding']);
export const hrAssigneeRoleSchema = z.enum(['hr', 'manager', 'it', 'employee', 'other']);
export const hrAttendanceStatusSchema = z.enum(['present', 'late', 'absent', 'excused', 'remote', 'half_day']);
export const hrLeaveStatusSchema = z.enum(['pending', 'approved', 'rejected', 'cancelled']);
export const hrLeaveOverAllowanceSchema = z.enum(['allow', 'block']);
export const hrDeclarationCategorySchema = z.enum(['travel', 'meals', 'accommodation', 'equipment', 'training', 'other']);
export const hrDeclarationStatusSchema = z.enum(['pending', 'approved', 'rejected', 'paid', 'cancelled']);
export const hrCoachingCategorySchema = z.enum([
  'performance',
  'quality',
  'behavior',
  'attendance',
  'development',
  'recognition',
]);
export const hrCoachingStatusSchema = z.enum(['open', 'acknowledged', 'closed']);
export const hrVisibilitySchema = z.enum(['internal', 'employee', 'client']);
export const hrEvaluationStatusSchema = z.enum(['draft', 'submitted', 'acknowledged']);
export const hrKpiUnitSchema = z.enum(['number', 'percent', 'seconds', 'minutes', 'currency']);
export const hrKpiDirectionSchema = z.enum(['higher_better', 'lower_better']);
export const hrMilestoneTypeSchema = z.enum(['goal', 'milestone', 'certification']);
export const hrMilestoneStatusSchema = z.enum(['planned', 'in_progress', 'achieved', 'missed']);

// ---------------------------------------------------------------------------
// Departments
// ---------------------------------------------------------------------------

export const createHrDepartmentSchema = z.object({
  name: shortText(120).min(1),
  description: z.string().max(2000).nullable().optional(),
  parentId: id.nullable().optional(),
  headEmployeeId: id.nullable().optional(),
  color,
});
export const updateHrDepartmentSchema = createHrDepartmentSchema.partial();

// ---------------------------------------------------------------------------
// Employees
// ---------------------------------------------------------------------------

export const hrEmployeeSensitiveSchema = z.object({
  dateOfBirth: isoDate.nullable().optional(),
  nationalId: shortText(100).nullable().optional(),
  taxId: shortText(100).nullable().optional(),
  address: z.string().max(1000).nullable().optional(),
  personalEmail: z.string().email().max(255).nullable().optional(),
  personalPhone: shortText(50).nullable().optional(),
  emergencyContactName: shortText(255).nullable().optional(),
  emergencyContactPhone: shortText(50).nullable().optional(),
  emergencyContactRelation: shortText(100).nullable().optional(),
  bankAccount: shortText(100).nullable().optional(),
  salaryAmount: z.number().nonnegative().nullable().optional(),
  salaryCurrency: z.string().length(3).nullable().optional(),
  salaryPeriod: z.enum(['hour', 'month', 'year']).nullable().optional(),
  notes: z.string().max(5000).nullable().optional(),
});

export const createHrEmployeeSchema = z.object({
  employeeNumber: shortText(50).nullable().optional(),
  firstName: shortText(120).min(1),
  lastName: shortText(120).min(1),
  preferredName: shortText(120).nullable().optional(),
  email: z.string().trim().email().max(255),
  phone: shortText(50).nullable().optional(),
  avatarUrl: z.string().url().max(500).nullable().optional(),
  pronouns: shortText(40).nullable().optional(),
  jobTitle: shortText(160).nullable().optional(),
  departmentId: id.nullable().optional(),
  managerId: id.nullable().optional(),
  /**
   * The legal entity (company) that employs them (`entities.id`). Defaults to
   * the entity the request is scoped to (`X-Legal-Entity-Id`), else the
   * workspace's default entity. Every HR record of the employee belongs to it.
   */
  legalEntityId: id.nullable().optional(),
  /**
   * Clerk id of the workspace member this employee is: every employee is
   * someone in this workspace (an INTERNAL or EMPLOYEE member). Leave it out
   * for someone who has been invited but hasn't accepted yet: the server then
   * needs a pending invite for `email` (or links the active member with that
   * email) and links the employee once the invite is accepted.
   */
  userId: z.string().trim().min(1).max(255).optional(),
  employmentType: hrEmploymentTypeSchema.optional(),
  status: hrEmployeeStatusSchema.optional(),
  startDate: isoDate.nullable().optional(),
  endDate: isoDate.nullable().optional(),
  probationEndDate: isoDate.nullable().optional(),
  location: shortText(160).nullable().optional(),
  timezone: shortText(60).nullable().optional(),
  weeklyHours: z.number().min(0).max(168).nullable().optional(),
  /** Work locations this employee may clock in at; null or empty is any of them. */
  workLocationIds: z.array(id).max(50).nullable().optional(),
  /** Only the fields sent change; `null` clears one. */
  customFields: z.record(z.string(), z.unknown()).optional(),
  /** Requires `employees:sensitive`; ignored with a 403 otherwise. */
  sensitive: hrEmployeeSensitiveSchema.optional(),
  /** Start this onboarding template right away. */
  onboardingTemplateId: id.optional(),
});
/** `userId` can be pointed at another member, never cleared (it is not nullable). */
export const updateHrEmployeeSchema = createHrEmployeeSchema
  .omit({ onboardingTemplateId: true })
  .partial();

/** Create an employee from an active workspace member (Clerk `userId`). */
export const createHrEmployeeFromMemberSchema = createHrEmployeeSchema
  .omit({ userId: true })
  .partial()
  .extend({
    userId: z.string().trim().min(1).max(255),
  });

/** Members who can become an employee: active, INTERNAL or EMPLOYEE, not linked yet. */
export const listHrAvailableMembersQuerySchema = z.object({
  search: z.string().max(200).optional(),
  limit: z.coerce.number<number>().int().min(1).max(200).optional(),
});

/** The most `customFilter`s one request takes. */
export const HR_CUSTOM_FILTERS_MAX = 10;

export const listHrEmployeesQuerySchema = z.object({
  search: z.string().max(200).optional(),
  status: z.string().max(200).optional(),
  departmentId: id.optional(),
  managerId: id.optional(),
  companyId: id.optional(),
  /** `<slug>:<value>` of a custom field; an employee matches all of them. */
  customFilter: z.array(z.string().max(500)).max(HR_CUSTOM_FILTERS_MAX).optional(),
  limit: z.coerce.number<number>().int().min(1).max(200).optional(),
  cursor: z.string().max(60).optional(),
});

// ---------------------------------------------------------------------------
// Custom fields of employees
// ---------------------------------------------------------------------------

/** The field types the HR team can pick from. */
export const HR_CUSTOM_FIELD_TYPES = [
  'text',
  'textarea',
  'number',
  'date',
  'single_select',
  'multi_select',
  'boolean',
  'file',
  'user_ref',
  'email',
  'phone',
  'url',
  'currency',
  'rating',
] as const;
export const hrCustomFieldTypeSchema = z.enum(HR_CUSTOM_FIELD_TYPES);
export type HrCustomFieldType = z.infer<typeof hrCustomFieldTypeSchema>;

export const hrCustomFieldLevelSchema = z.enum(['none', 'view', 'edit']);
export type HrCustomFieldLevel = z.infer<typeof hrCustomFieldLevelSchema>;

/**
 * What each audience may do with a field: the employee's own manager, the
 * employee in My HR, and everyone else who can open the employee records. HR
 * always sees and edits every field.
 */
export const hrCustomFieldAccessSchema = z.object({
  manager: hrCustomFieldLevelSchema,
  employee: hrCustomFieldLevelSchema,
  others: hrCustomFieldLevelSchema,
});
export type HrCustomFieldAccess = z.infer<typeof hrCustomFieldAccessSchema>;

const hrCustomFieldConfigSchema = z.object({
  min: z.number().nullable().optional(),
  max: z.number().nullable().optional(),
  step: z.number().nullable().optional(),
  maxRating: z.number().nullable().optional(),
  currency: z.string().max(3).nullable().optional(),
});

export const createHrCustomFieldSchema = z.object({
  name: shortText(100).min(1),
  slug: z.string().min(1).max(100).regex(/^[a-z0-9_]+$/),
  fieldType: hrCustomFieldTypeSchema,
  description: z.string().max(500).nullable().optional(),
  /** The section of the profile it is shown in. */
  group: shortText(100).nullable().optional(),
  required: z.boolean().optional(),
  options: z.array(selectOptionSchema).max(200).optional(),
  config: hrCustomFieldConfigSchema.optional(),
  /** Left out: HR only. */
  access: hrCustomFieldAccessSchema.optional(),
});
export type CreateHrCustomFieldInput = z.input<typeof createHrCustomFieldSchema>;

/** The slug and the type stay as they were made. */
export const updateHrCustomFieldSchema = createHrCustomFieldSchema
  .omit({ slug: true, fieldType: true })
  .partial()
  .extend({ archived: z.boolean().optional() });
export type UpdateHrCustomFieldInput = z.input<typeof updateHrCustomFieldSchema>;

// ---------------------------------------------------------------------------
// Client assignments
// ---------------------------------------------------------------------------

export const createHrAssignmentSchema = z.object({
  employeeId: id,
  companyId: id,
  role: shortText(120).nullable().optional(),
  allocationPercent: z.number().min(0).max(100).optional(),
  isPrimary: z.boolean().optional(),
  startDate: isoDate,
  endDate: isoDate.nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
});
export const updateHrAssignmentSchema = createHrAssignmentSchema
  .omit({ employeeId: true, companyId: true })
  .partial();

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

export const hrChecklistTemplateItemSchema = z.object({
  id: z.string().min(1).max(40),
  title: shortText(255).min(1),
  description: z.string().max(2000).nullable().optional(),
  assigneeRole: hrAssigneeRoleSchema,
  dueOffsetDays: z.number().int().min(-365).max(365),
  visibleToEmployee: z.boolean(),
});

export const createHrChecklistTemplateSchema = z.object({
  name: shortText(160).min(1),
  description: z.string().max(2000).nullable().optional(),
  kind: hrChecklistKindSchema,
  departmentId: id.nullable().optional(),
  items: z.array(hrChecklistTemplateItemSchema).max(200),
  isDefault: z.boolean().optional(),
});
export const updateHrChecklistTemplateSchema = createHrChecklistTemplateSchema.partial();

export const startHrChecklistSchema = z.object({
  templateId: id,
  /**
   * Anchor for due dates. Defaults to the start date (onboarding) or the end
   * date (offboarding). Offboarding needs one of the two: it is the last
   * working day, and it becomes the employee's end date when none is set.
   */
  anchorDate: isoDate.optional(),
  /** Offboard someone who has not started yet (still onboarding, or a start date in the future). */
  force: z.boolean().optional(),
});

export const createHrChecklistTaskSchema = z.object({
  title: shortText(255).min(1),
  description: z.string().max(2000).nullable().optional(),
  assigneeRole: hrAssigneeRoleSchema.optional(),
  assigneeUserId: z.string().max(255).nullable().optional(),
  dueDate: isoDate.nullable().optional(),
  visibleToEmployee: z.boolean().optional(),
});
export const updateHrChecklistTaskSchema = createHrChecklistTaskSchema.partial().extend({
  completed: z.boolean().optional(),
});

// ---------------------------------------------------------------------------
// Shifts & attendance
// ---------------------------------------------------------------------------

export const createHrShiftSchema = z.object({
  employeeId: id,
  companyId: id.nullable().optional(),
  startsAt: isoDateTime,
  endsAt: isoDateTime,
  /** What the employee is scheduled to do, e.g. "Cashier". */
  workType: shortText(100).nullable().optional(),
  /** Unpaid break inside the shift: send both or neither (the service checks the window). */
  breakStartsAt: isoDateTime.nullable().optional(),
  breakEndsAt: isoDateTime.nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
});
export const updateHrShiftSchema = createHrShiftSchema.omit({ employeeId: true }).partial();

/** A shift posted for anyone who wants to work it; employees sign up and a manager approves who gets it. */
export const createHrOpenShiftSchema = z.object({
  companyId: id.nullable().optional(),
  /** Only this department (and those under it) sees it; leave out for everyone. */
  departmentId: id.nullable().optional(),
  startsAt: isoDateTime,
  endsAt: isoDateTime,
  workType: shortText(100).nullable().optional(),
  breakStartsAt: isoDateTime.nullable().optional(),
  breakEndsAt: isoDateTime.nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
  /** How many people the shift needs. */
  spots: z.number().int().min(1).max(100).optional(),
});
export const updateHrOpenShiftSchema = createHrOpenShiftSchema.partial();

/** A manager's answer to a shift request; approving puts the shift on the rooster. */
export const reviewHrShiftRequestSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  note: z.string().max(2000).nullable().optional(),
});

export const createHrAttendanceSchema = z.object({
  employeeId: id,
  companyId: id.nullable().optional(),
  date: isoDate,
  clockIn: isoDateTime.nullable().optional(),
  clockOut: isoDateTime.nullable().optional(),
  breakMinutes: z.number().int().min(0).max(1440).optional(),
  status: hrAttendanceStatusSchema.optional(),
  notes: z.string().max(2000).nullable().optional(),
});
export const updateHrAttendanceSchema = createHrAttendanceSchema.omit({ employeeId: true }).partial();

export const importHrAttendanceSchema = z.object({
  /** Rows keyed by employee email or employee number. */
  rows: z
    .array(
      z.object({
        employee: z.string().min(1).max(255),
        date: isoDate,
        clockIn: isoDateTime.nullable().optional(),
        clockOut: isoDateTime.nullable().optional(),
        breakMinutes: z.number().int().min(0).max(1440).optional(),
        status: hrAttendanceStatusSchema.optional(),
        notes: z.string().max(2000).nullable().optional(),
      }),
    )
    .min(1)
    .max(5000),
  /** Check every row (employee match, times, break) without writing anything. */
  dryRun: z.boolean().optional(),
});

// ---------------------------------------------------------------------------
// Leave
// ---------------------------------------------------------------------------

export const createHrLeaveTypeSchema = z.object({
  name: shortText(120).min(1),
  color,
  isPaid: z.boolean().optional(),
  requiresApproval: z.boolean().optional(),
  defaultAllowanceDays: z.number().min(0).max(366).nullable().optional(),
  /** A request longer than what is left: `allow` with a warning (default) or `block`. */
  overAllowance: hrLeaveOverAllowanceSchema.optional(),
  isActive: z.boolean().optional(),
});
export const updateHrLeaveTypeSchema = createHrLeaveTypeSchema.partial();

export const setHrLeaveAllowanceSchema = z.object({
  employeeId: id,
  leaveTypeId: id,
  year: z.number().int().min(2000).max(2100),
  /** `null` takes the employee's own allowance away: back to the leave type's default. */
  days: z.number().min(0).max(366).nullable(),
});

export const createHrLeaveRequestSchema = z.object({
  employeeId: id,
  leaveTypeId: id,
  startDate: isoDate,
  endDate: isoDate,
  /** Defaults to working days (Mon–Fri) in the range. */
  days: z.number().min(0.5).max(366).optional(),
  reason: z.string().max(2000).nullable().optional(),
});

export const reviewHrLeaveRequestSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  note: z.string().max(2000).nullable().optional(),
});

// ---------------------------------------------------------------------------
// Declarations (expense claims)
// ---------------------------------------------------------------------------

/** Receipt uploads: one image or PDF per declaration, sent as multipart `file`. */
export const HR_DECLARATION_RECEIPT_MAX_BYTES = 10 * 1024 * 1024;
export const HR_DECLARATION_RECEIPT_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] as const;
export const HR_DECLARATION_CURRENCIES = ['EUR', 'USD', 'GBP'] as const;

/** Amount in major units, at most two decimals (12.5 = twelve euros fifty). */
const declarationAmount = z
  .number()
  .positive()
  .max(1_000_000)
  .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, 'Use at most two decimals');

const declarationFields = {
  expenseDate: isoDate,
  category: hrDeclarationCategorySchema,
  description: z.string().trim().min(1).max(2000),
  amount: declarationAmount,
  currency: z.enum(HR_DECLARATION_CURRENCIES).optional(),
};

/**
 * The WeldFlow project the expense counts toward (FLOW-019); null takes the tag
 * off. Back office only: a claim filed in My HR (`hrSelfDeclarationSchema`) has
 * none, HR tags it.
 */
const declarationProject = { projectId: z.string().min(1).max(255).nullable().optional() };

export const createHrDeclarationSchema = z.object({ employeeId: id, ...declarationFields, ...declarationProject });

export const updateHrDeclarationSchema = z.object({ ...declarationFields, ...declarationProject }).partial();

export const reviewHrDeclarationSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  note: z.string().max(2000).nullable().optional(),
});

// ---------------------------------------------------------------------------
// Absences (sick reports)
// ---------------------------------------------------------------------------

export const hrAbsenceFirstDaySchema = z.enum(['full', 'half']);

/** Practical matters only (how to reach the employee); not a place for medical details. */
const absenceNote = z.string().trim().max(1000).nullable().optional();

export const createHrAbsenceSchema = z.object({
  employeeId: id,
  /** First sick day. */
  startDate: isoDate,
  /** Defaults to a full day. */
  firstDay: hrAbsenceFirstDaySchema.optional(),
  /** Last sick day; leave out while the employee is still absent. */
  endDate: isoDate.nullable().optional(),
  note: absenceNote,
});

export const updateHrAbsenceSchema = z.object({
  startDate: isoDate.optional(),
  firstDay: hrAbsenceFirstDaySchema.optional(),
  /** `null` reopens a report that was closed by mistake. */
  endDate: isoDate.nullable().optional(),
  note: absenceNote,
});

export const recoverHrAbsenceSchema = z.object({
  /** Last sick day, inclusive. */
  endDate: isoDate,
});

// ---------------------------------------------------------------------------
// Coaching
// ---------------------------------------------------------------------------

export const hrCoachingActionItemSchema = z.object({
  id: z.string().min(1).max(40),
  text: shortText(500).min(1),
  done: z.boolean(),
});

export const createHrCoachingLogSchema = z.object({
  employeeId: id,
  companyId: id.nullable().optional(),
  coachUserId: z.string().max(255).nullable().optional(),
  coachName: shortText(255).nullable().optional(),
  sessionDate: isoDate,
  category: hrCoachingCategorySchema.optional(),
  topic: shortText(255).min(1),
  notes: z.string().max(20000).nullable().optional(),
  actionItems: z.array(hrCoachingActionItemSchema).max(50).optional(),
  followUpDate: isoDate.nullable().optional(),
  status: hrCoachingStatusSchema.optional(),
  visibility: hrVisibilitySchema.optional(),
});
export const updateHrCoachingLogSchema = createHrCoachingLogSchema.omit({ employeeId: true }).partial();

// ---------------------------------------------------------------------------
// Evaluations
// ---------------------------------------------------------------------------

export const hrEvaluationCriterionSchema = z.object({
  id: z.string().min(1).max(40),
  label: shortText(200).min(1),
  description: z.string().max(1000).nullable().optional(),
  weight: z.number().min(0).max(100),
  maxScore: z.number().min(1).max(100),
});

export const createHrEvaluationFormSchema = z.object({
  name: shortText(160).min(1),
  description: z.string().max(2000).nullable().optional(),
  criteria: z.array(hrEvaluationCriterionSchema).min(1).max(50),
  isActive: z.boolean().optional(),
});
export const updateHrEvaluationFormSchema = createHrEvaluationFormSchema.partial();

export const hrEvaluationScoreSchema = z.object({
  criterionId: z.string().min(1).max(40),
  score: z.number().min(0).max(100),
  comment: z.string().max(2000).nullable().optional(),
});

export const createHrEvaluationSchema = z.object({
  employeeId: id,
  formId: id,
  companyId: id.nullable().optional(),
  periodStart: isoDate.nullable().optional(),
  periodEnd: isoDate.nullable().optional(),
  scores: z.array(hrEvaluationScoreSchema).max(50).optional(),
  summary: z.string().max(20000).nullable().optional(),
  sharedWithClient: z.boolean().optional(),
  /** Submit straight away instead of saving a draft. */
  submit: z.boolean().optional(),
});
export const updateHrEvaluationSchema = createHrEvaluationSchema
  .omit({ employeeId: true, formId: true })
  .partial();

// ---------------------------------------------------------------------------
// KPIs & milestones
// ---------------------------------------------------------------------------

export const createHrKpiDefinitionSchema = z.object({
  name: shortText(120).min(1),
  description: z.string().max(2000).nullable().optional(),
  unit: hrKpiUnitSchema.optional(),
  direction: hrKpiDirectionSchema.optional(),
  target: z.number().nullable().optional(),
  companyId: id.nullable().optional(),
  isActive: z.boolean().optional(),
});
export const updateHrKpiDefinitionSchema = createHrKpiDefinitionSchema.partial();

export const createHrKpiValueSchema = z.object({
  kpiId: id,
  employeeId: id,
  companyId: id.nullable().optional(),
  periodStart: isoDate,
  periodEnd: isoDate,
  value: z.number(),
  sharedWithClient: z.boolean().optional(),
});
export const updateHrKpiValueSchema = createHrKpiValueSchema
  .omit({ kpiId: true, employeeId: true })
  .partial();

export const importHrKpiValuesSchema = z.object({
  kpiId: id,
  periodStart: isoDate,
  periodEnd: isoDate,
  sharedWithClient: z.boolean().optional(),
  rows: z
    .array(
      z.object({
        employee: z.string().min(1).max(255),
        value: z.number(),
        companyId: id.nullable().optional(),
      }),
    )
    .min(1)
    .max(5000),
});

export const createHrMilestoneSchema = z.object({
  employeeId: id,
  companyId: id.nullable().optional(),
  title: shortText(255).min(1),
  description: z.string().max(5000).nullable().optional(),
  type: hrMilestoneTypeSchema.optional(),
  status: hrMilestoneStatusSchema.optional(),
  dueDate: isoDate.nullable().optional(),
  achievedAt: isoDate.nullable().optional(),
  sharedWithClient: z.boolean().optional(),
});
export const updateHrMilestoneSchema = createHrMilestoneSchema.omit({ employeeId: true }).partial();

// ---------------------------------------------------------------------------
// Work locations & announcements
// ---------------------------------------------------------------------------

export const createHrWorkLocationSchema = z.object({
  name: shortText(160).min(1),
  address: z.string().trim().max(500).nullable().optional(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  /** How far from the point still counts as being there. */
  radiusMeters: z.number().int().min(25).max(5000).optional(),
  isActive: z.boolean().optional(),
});
export const updateHrWorkLocationSchema = createHrWorkLocationSchema.partial();

export const createHrAnnouncementSchema = z.object({
  title: shortText(200).min(1),
  body: z.string().trim().min(1).max(20000),
  pinned: z.boolean().optional(),
  /** Departments it is for (and the ones under them); empty or left out is every employee. */
  departmentIds: z.array(id).max(100).optional(),
  /** Send a push notification to the audience's WeldHR app. */
  notify: z.boolean().optional(),
});
export const updateHrAnnouncementSchema = createHrAnnouncementSchema.omit({ notify: true }).partial();

// ---------------------------------------------------------------------------
// Settings (back office)
// ---------------------------------------------------------------------------

/** What employees may do for themselves in My HR. */
export const updateHrSettingsSchema = z.object({
  employeeSelfClockIn: z.boolean().optional(),
  clockInRequiresLocation: z.boolean().optional(),
  employeeLeaveRequests: z.boolean().optional(),
  employeeDeclarations: z.boolean().optional(),
});

// ---------------------------------------------------------------------------
// My HR (self-service, /api/weldhr/me)
// ---------------------------------------------------------------------------

/** Where the device is, from its GPS; `accuracy` is the radius of uncertainty in metres. */
export const hrGeoPointSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracy: z.number().min(0).max(100_000).nullable().optional(),
});

export const hrSelfClockSchema = z.object({
  /** `switch` clocks out of the open record and straight in on `shiftId`. */
  action: z.enum(['in', 'out', 'switch']),
  /**
   * The shift to clock in on, or to switch to. Clocking in without one picks
   * the first of today's shifts that has not ended.
   */
  shiftId: id.optional(),
  /** Required while the workspace requires being at a work location to clock in or out. */
  location: hrGeoPointSchema.optional(),
});

/** Signing up for an open shift; the times come from the open shift. */
export const hrSelfOpenShiftRequestSchema = z.object({
  note: z.string().max(1000).nullable().optional(),
});

export const hrSelfLeaveRequestSchema = z.object({
  leaveTypeId: id,
  startDate: isoDate,
  endDate: isoDate,
  reason: z.string().max(2000).nullable().optional(),
});

/** An employee asking to work a shift (My HR); a manager approves or rejects it. */
export const hrSelfShiftRequestSchema = z.object({
  startsAt: isoDateTime,
  endsAt: isoDateTime,
  workType: shortText(100).nullable().optional(),
  note: z.string().max(1000).nullable().optional(),
});

/** A declaration an employee files for themselves. */
export const hrSelfDeclarationSchema = z.object(declarationFields);

/** An employee reporting themselves sick. Recovering uses `recoverHrAbsenceSchema`. */
export const hrSelfAbsenceSchema = z.object({
  startDate: isoDate,
  /** Defaults to a full day. */
  firstDay: hrAbsenceFirstDaySchema.optional(),
  note: absenceNote,
});

export const hrSelfAcknowledgeSchema = z.object({
  comment: z.string().max(5000).nullable().optional(),
});

export type CreateHrEmployeeInput = z.infer<typeof createHrEmployeeSchema>;
export type CreateHrEmployeeFromMemberInput = z.infer<typeof createHrEmployeeFromMemberSchema>;
export type UpdateHrEmployeeInput = z.infer<typeof updateHrEmployeeSchema>;
export type HrEmployeeSensitiveInput = z.infer<typeof hrEmployeeSensitiveSchema>;
export type CreateHrAssignmentInput = z.infer<typeof createHrAssignmentSchema>;
export type UpdateHrAssignmentInput = z.infer<typeof updateHrAssignmentSchema>;
export type CreateHrChecklistTemplateInput = z.infer<typeof createHrChecklistTemplateSchema>;
export type HrChecklistTemplateItemInput = z.infer<typeof hrChecklistTemplateItemSchema>;
export type CreateHrChecklistTaskInput = z.infer<typeof createHrChecklistTaskSchema>;
export type UpdateHrChecklistTaskInput = z.infer<typeof updateHrChecklistTaskSchema>;
export type CreateHrShiftInput = z.infer<typeof createHrShiftSchema>;
export type ReviewHrShiftRequestInput = z.infer<typeof reviewHrShiftRequestSchema>;
export type CreateHrOpenShiftInput = z.infer<typeof createHrOpenShiftSchema>;
export type UpdateHrOpenShiftInput = z.infer<typeof updateHrOpenShiftSchema>;
export type CreateHrWorkLocationInput = z.infer<typeof createHrWorkLocationSchema>;
export type UpdateHrWorkLocationInput = z.infer<typeof updateHrWorkLocationSchema>;
export type CreateHrAnnouncementInput = z.infer<typeof createHrAnnouncementSchema>;
export type UpdateHrAnnouncementInput = z.infer<typeof updateHrAnnouncementSchema>;
export type HrGeoPointInput = z.infer<typeof hrGeoPointSchema>;
export type HrSelfServiceOpenShiftRequestInput = z.infer<typeof hrSelfOpenShiftRequestSchema>;
export type CreateHrAttendanceInput = z.infer<typeof createHrAttendanceSchema>;
export type UpdateHrAttendanceInput = z.infer<typeof updateHrAttendanceSchema>;
export type ImportHrAttendanceInput = z.infer<typeof importHrAttendanceSchema>;
export type CreateHrLeaveTypeInput = z.infer<typeof createHrLeaveTypeSchema>;
export type CreateHrLeaveRequestInput = z.infer<typeof createHrLeaveRequestSchema>;
export type ReviewHrLeaveRequestInput = z.infer<typeof reviewHrLeaveRequestSchema>;
export type CreateHrDeclarationInput = z.infer<typeof createHrDeclarationSchema>;
export type UpdateHrDeclarationInput = z.infer<typeof updateHrDeclarationSchema>;
export type ReviewHrDeclarationInput = z.infer<typeof reviewHrDeclarationSchema>;
export type CreateHrAbsenceInput = z.infer<typeof createHrAbsenceSchema>;
export type UpdateHrAbsenceInput = z.infer<typeof updateHrAbsenceSchema>;
export type RecoverHrAbsenceInput = z.infer<typeof recoverHrAbsenceSchema>;
export type CreateHrCoachingLogInput = z.infer<typeof createHrCoachingLogSchema>;
export type UpdateHrCoachingLogInput = z.infer<typeof updateHrCoachingLogSchema>;
export type HrCoachingActionItemInput = z.infer<typeof hrCoachingActionItemSchema>;
export type CreateHrEvaluationFormInput = z.infer<typeof createHrEvaluationFormSchema>;
export type HrEvaluationCriterionInput = z.infer<typeof hrEvaluationCriterionSchema>;
export type CreateHrEvaluationInput = z.infer<typeof createHrEvaluationSchema>;
export type UpdateHrEvaluationInput = z.infer<typeof updateHrEvaluationSchema>;
export type CreateHrKpiDefinitionInput = z.infer<typeof createHrKpiDefinitionSchema>;
export type CreateHrKpiValueInput = z.infer<typeof createHrKpiValueSchema>;
export type ImportHrKpiValuesInput = z.infer<typeof importHrKpiValuesSchema>;
export type CreateHrMilestoneInput = z.infer<typeof createHrMilestoneSchema>;
export type UpdateHrMilestoneInput = z.infer<typeof updateHrMilestoneSchema>;
export type UpdateHrSettingsInput = z.infer<typeof updateHrSettingsSchema>;
export type HrSelfServiceLeaveRequestInput = z.infer<typeof hrSelfLeaveRequestSchema>;
export type HrSelfServiceShiftRequestInput = z.infer<typeof hrSelfShiftRequestSchema>;
export type HrSelfServiceDeclarationInput = z.infer<typeof hrSelfDeclarationSchema>;
export type HrSelfServiceAbsenceInput = z.infer<typeof hrSelfAbsenceSchema>;
export type HrSelfServiceClockInput = z.infer<typeof hrSelfClockSchema>;
export type HrSelfServiceAcknowledgeInput = z.infer<typeof hrSelfAcknowledgeSchema>;
export type CreateHrDepartmentInput = z.infer<typeof createHrDepartmentSchema>;
