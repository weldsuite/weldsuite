/**
 * App-API WeldHR domain client — `/api/weldhr/*`.
 *
 * Sensitive employee data only travels on `getSensitive` / `updateSensitive`,
 * which are gated on `employees:sensitive` and audited server-side. Every
 * other employee read returns the public projection (`hasSensitive` tells the
 * UI whether there is anything to reveal).
 */

import type { ClientApi, DataResponse, ListResponse } from '../types';
import { buildQueryString } from '../types';
import type {
  CreateHrAssignmentInput,
  CreateHrAbsenceInput,
  CreateHrAttendanceInput,
  CreateHrChecklistTaskInput,
  CreateHrChecklistTemplateInput,
  CreateHrCoachingLogInput,
  CreateHrCustomFieldInput,
  CreateHrDeclarationInput,
  CreateHrDepartmentInput,
  CreateHrEmployeeFromMemberInput,
  CreateHrEmployeeInput,
  CreateHrEvaluationFormInput,
  CreateHrEvaluationInput,
  CreateHrKpiDefinitionInput,
  CreateHrKpiValueInput,
  CreateHrLeaveRequestInput,
  CreateHrLeaveTypeInput,
  CreateHrMilestoneInput,
  CreateHrAnnouncementInput,
  CreateHrOpenShiftInput,
  CreateHrShiftInput,
  CreateHrWorkLocationInput,
  HrSelfServiceOpenShiftRequestInput,
  UpdateHrAnnouncementInput,
  UpdateHrOpenShiftInput,
  UpdateHrWorkLocationInput,
  HrCustomFieldAccess,
  HrCustomFieldType,
  HrEmployeeSensitiveInput,
  HrSelfServiceAcknowledgeInput,
  HrSelfServiceClockInput,
  HrSelfServiceAbsenceInput,
  HrSelfServiceDeclarationInput,
  HrSelfServiceLeaveRequestInput,
  HrSelfServiceShiftRequestInput,
  ImportHrAttendanceInput,
  ImportHrKpiValuesInput,
  RecoverHrAbsenceInput,
  ReviewHrDeclarationInput,
  ReviewHrLeaveRequestInput,
  ReviewHrShiftRequestInput,
  UpdateHrAssignmentInput,
  UpdateHrAbsenceInput,
  UpdateHrAttendanceInput,
  UpdateHrChecklistTaskInput,
  UpdateHrCoachingLogInput,
  UpdateHrCustomFieldInput,
  UpdateHrDeclarationInput,
  UpdateHrEmployeeInput,
  UpdateHrEvaluationInput,
  UpdateHrMilestoneInput,
  UpdateHrSettingsInput,
} from '../schemas/weldhr';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type HrEmploymentType = 'full_time' | 'part_time' | 'contractor' | 'intern' | 'temporary';
export type HrEmployeeStatus = 'onboarding' | 'active' | 'on_leave' | 'offboarding' | 'terminated';
export type HrAssigneeRole = 'hr' | 'manager' | 'it' | 'employee' | 'other';
export type HrAttendanceStatus = 'present' | 'late' | 'absent' | 'excused' | 'remote' | 'half_day';
export type HrLeaveStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';
export type HrShiftRequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';
export type HrAbsenceStatus = 'ongoing' | 'completed';
export type HrAbsenceFirstDay = 'full' | 'half';
export type HrDeclarationCategory = 'travel' | 'meals' | 'accommodation' | 'equipment' | 'training' | 'other';
export type HrDeclarationStatus = 'pending' | 'approved' | 'rejected' | 'paid' | 'cancelled';
export type HrCoachingCategory = 'performance' | 'quality' | 'behavior' | 'attendance' | 'development' | 'recognition';
export type HrCoachingStatus = 'open' | 'acknowledged' | 'closed';
export type HrVisibility = 'internal' | 'employee' | 'client';
export type HrEvaluationStatus = 'draft' | 'submitted' | 'acknowledged';
export type HrKpiUnit = 'number' | 'percent' | 'seconds' | 'minutes' | 'currency';
export type HrKpiDirection = 'higher_better' | 'lower_better';
export type HrMilestoneType = 'goal' | 'milestone' | 'certification';
export type HrMilestoneStatus = 'planned' | 'in_progress' | 'achieved' | 'missed';

export interface HrClientRef {
  companyId: string;
  companyName: string | null;
  isPrimary: boolean;
}

export interface HrEmployee {
  id: string;
  employeeNumber: string | null;
  firstName: string;
  lastName: string;
  preferredName: string | null;
  displayName: string;
  email: string;
  phone: string | null;
  avatarUrl: string | null;
  pronouns: string | null;
  jobTitle: string | null;
  departmentId: string | null;
  managerId: string | null;
  /** The legal entity that employs them; null only for rows from before the workspace had entities. */
  legalEntityId: string | null;
  /** Filled on the directory and detail reads. */
  legalEntityName?: string | null;
  userId: string | null;
  employmentType: HrEmploymentType;
  status: HrEmployeeStatus;
  startDate: string | null;
  endDate: string | null;
  probationEndDate: string | null;
  location: string | null;
  timezone: string | null;
  weeklyHours: number | null;
  /** Work locations they may clock in at; null or empty is any. */
  workLocationIds?: string[] | null;
  customFields: Record<string, unknown> | null;
  /** The names of the members in person fields, by user id. */
  customFieldPeople?: Record<string, string>;
  hasSensitive: boolean;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface HrEmployeeListItem extends HrEmployee {
  departmentName: string | null;
  managerName: string | null;
  clients: HrClientRef[];
}

/** A custom field of employees, as the HR team made it in WeldHR's settings. */
export interface HrCustomField {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  fieldType: HrCustomFieldType;
  options: { label: string; value: string; color?: string }[] | null;
  config: { min?: number; max?: number; step?: number; maxRating?: number; currency?: string };
  required: boolean;
  /** The section of the profile it is shown in. */
  group: string | null;
  sortOrder: number;
  /** Kept with its values, but shown nowhere. Only listed for whoever manages the fields. */
  archived: boolean;
  access: HrCustomFieldAccess;
}

/** What a `file` field holds; the file itself is fetched on its own. */
export interface HrCustomFieldFile {
  name: string;
  contentType: string;
  size: number;
}

/** A field HR shares with the employee, in My HR. */
export type HrSelfCustomField = Omit<HrCustomField, 'archived' | 'access'> & { canEdit: boolean };

export interface HrSelfCustomFields {
  fields: HrSelfCustomField[];
  values: Record<string, unknown>;
  people: Record<string, string>;
}

export interface HrEmployeeDetail extends HrEmployeeListItem {
  /** What the caller may do with each custom field they see on this employee. */
  customFieldAccess?: Record<string, 'view' | 'edit'>;
  directReports: Array<{
    id: string;
    displayName: string;
    jobTitle: string | null;
    avatarUrl: string | null;
    status: HrEmployeeStatus;
  }>;
}

export interface HrEmployeeSensitive {
  dateOfBirth?: string | null;
  nationalId?: string | null;
  taxId?: string | null;
  address?: string | null;
  personalEmail?: string | null;
  personalPhone?: string | null;
  emergencyContactName?: string | null;
  emergencyContactPhone?: string | null;
  emergencyContactRelation?: string | null;
  bankAccount?: string | null;
  salaryAmount?: number | null;
  salaryCurrency?: string | null;
  salaryPeriod?: 'hour' | 'month' | 'year' | null;
  notes?: string | null;
}

export interface HrOrgChartNode {
  id: string;
  displayName: string;
  jobTitle: string | null;
  avatarUrl: string | null;
  managerId: string | null;
  departmentId: string | null;
  status: HrEmployeeStatus;
}

export interface HrDepartment {
  id: string;
  name: string;
  description: string | null;
  parentId: string | null;
  headEmployeeId: string | null;
  /** Null without a head, when their employee record was deleted, and when they work for a legal entity the caller may not see. */
  headEmployeeName: string | null;
  color: string | null;
  employeeCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface HrAssignment {
  id: string;
  employeeId: string;
  companyId: string;
  companyName: string | null;
  /** The company was deleted in WeldCRM: the assignment is kept as history but no longer active. */
  companyDeleted: boolean;
  employeeName: string;
  employeeJobTitle: string | null;
  employeeAvatarUrl: string | null;
  employeeStatus: HrEmployeeStatus;
  role: string | null;
  allocationPercent: number;
  isPrimary: boolean;
  startDate: string;
  endDate: string | null;
  notes: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface HrClientAccount {
  companyId: string;
  companyName: string | null;
  activeCount: number;
  totalCount: number;
  fte: number;
}

export interface HrChecklistTemplateItem {
  id: string;
  title: string;
  description?: string | null;
  assigneeRole: HrAssigneeRole;
  dueOffsetDays: number;
  visibleToEmployee: boolean;
}

export interface HrChecklistTemplate {
  id: string;
  name: string;
  description: string | null;
  kind: 'onboarding' | 'offboarding';
  departmentId: string | null;
  items: HrChecklistTemplateItem[];
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface HrChecklistTask {
  id: string;
  checklistId: string;
  employeeId: string;
  title: string;
  description: string | null;
  assigneeRole: HrAssigneeRole;
  assigneeUserId: string | null;
  assigneeName: string | null;
  dueDate: string | null;
  visibleToEmployee: boolean;
  sortOrder: number;
  completedAt: string | null;
  completedBy: string | null;
  completedByName: string | null;
}

export interface HrChecklist {
  id: string;
  employeeId: string;
  employeeName: string;
  templateId: string | null;
  kind: 'onboarding' | 'offboarding';
  name: string;
  status: 'in_progress' | 'completed' | 'cancelled';
  startedAt: string;
  completedAt: string | null;
  tasks: HrChecklistTask[];
  progress: { done: number; total: number };
}

export interface HrChecklistOutcome {
  checklistCompleted: boolean;
  kind: string;
  employeeId: string;
  employeeStatus: string | null;
}

export interface HrShift {
  id: string;
  employeeId: string;
  employeeName: string;
  companyId: string | null;
  companyName: string | null;
  startsAt: string;
  endsAt: string;
  /** What the employee is scheduled to do, e.g. "Cashier". */
  workType: string | null;
  /** Unpaid break inside the shift; both set or both null. */
  breakStartsAt: string | null;
  breakEndsAt: string | null;
  notes: string | null;
}

/** A shift posted for employees who want to work it, as the back office sees it. */
export interface HrOpenShift {
  id: string;
  companyId: string | null;
  companyName: string | null;
  /** Only this department (and those under it) sees it; null is everyone. */
  departmentId: string | null;
  departmentName: string | null;
  startsAt: string;
  endsAt: string;
  workType: string | null;
  breakStartsAt: string | null;
  breakEndsAt: string | null;
  notes: string | null;
  /** How many people it needs. */
  spots: number;
  /** `cancelled` once withdrawn; full is `spotsLeft === 0`. */
  status: HrOpenShiftStatus;
  /** People on it: approved sign-ups whose shift is still on the rooster. */
  filled: number;
  /** Sign-ups waiting for an answer (Attendance → Requests). */
  pending: number;
  spotsLeft: number;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export type HrOpenShiftStatus = 'open' | 'cancelled';

/** An open shift the employee can sign up for (or did). */
export interface HrSelfOpenShift {
  id: string;
  startsAt: string;
  endsAt: string;
  workType: string | null;
  breakStartsAt: string | null;
  breakEndsAt: string | null;
  notes: string | null;
  companyName: string | null;
  departmentName: string | null;
  spots: number;
  spotsLeft: number;
  /** Their latest sign-up for it; null when they have not signed up. */
  myRequest: { id: string; status: HrShiftRequestStatus; reviewNote: string | null } | null;
}

/** A place employees clock in at (WeldHR settings → Work locations). */
export interface HrWorkLocation {
  id: string;
  name: string;
  address: string | null;
  latitude: number;
  longitude: number;
  /** How far from the point still counts as being there. */
  radiusMeters: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

/** An announcement as HR lists it. */
export interface HrAnnouncement {
  id: string;
  title: string;
  /** Plain text; keep line breaks when showing it. */
  body: string;
  pinned: boolean;
  /** Empty: every employee. */
  departmentIds: string[];
  departmentNames: string[];
  publishedAt: string;
  /** When the push went out; null when none was sent. */
  notifiedAt: string | null;
  createdBy: string | null;
  createdByName: string | null;
  /** Active employees it is meant for, and how many of them have opened it. */
  audienceCount: number;
  readCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface HrAnnouncementRead {
  employeeId: string;
  employeeName: string;
  /** Null: not read yet. */
  readAt: string | null;
  /** These three are null for a caller who may not read employees, or not those of this one's legal entity. */
  departmentName: string | null;
  avatarUrl: string | null;
  userId: string | null;
}

/** An announcement meant for me. */
export interface HrSelfAnnouncement {
  id: string;
  title: string;
  body: string;
  pinned: boolean;
  publishedAt: string;
  updatedAt: string;
  createdByName: string | null;
  /** When I first opened it; null while unread. */
  readAt: string | null;
}

export interface HrSelfAnnouncements {
  /** Pinned first, then newest. */
  announcements: HrSelfAnnouncement[];
  unread: number;
}

/** A shift an employee asked to work, as a manager sees it. */
export interface HrShiftRequest {
  id: string;
  employeeId: string;
  employeeName: string;
  /** Set when it is a sign-up for an open shift. */
  openShiftId: string | null;
  startsAt: string;
  endsAt: string;
  /** What they offer to do ("Cashier"). */
  workType: string | null;
  /** Their note to the manager. */
  note: string | null;
  status: HrShiftRequestStatus;
  /** The shift approving it created. */
  shiftId: string | null;
  reviewedBy: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  createdAt: string;
}

export interface HrAttendanceRecord {
  id: string;
  employeeId: string;
  employeeName: string;
  companyId: string | null;
  companyName: string | null;
  shiftId: string | null;
  date: string;
  clockIn: string | null;
  clockOut: string | null;
  breakMinutes: number;
  workedMinutes: number | null;
  lateMinutes: number;
  status: HrAttendanceStatus;
  source: 'portal' | 'manual' | 'import' | 'api';
  notes: string | null;
  approvedBy: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  /** Where a self-service clock-in/out happened, while a location is required; absent from an API that predates it. */
  clockInLocationId?: string | null;
  clockInLocationName?: string | null;
  clockInLatitude?: number | null;
  clockInLongitude?: number | null;
  clockOutLocationId?: string | null;
  clockOutLocationName?: string | null;
  clockOutLatitude?: number | null;
  clockOutLongitude?: number | null;
  createdAt: string;
}

export interface HrAttendanceSummary {
  records: number;
  workedMinutes: number;
  lateMinutes: number;
  byStatus: Record<string, number>;
  attendanceRate: number | null;
}

export interface HrImportResult {
  /** With `dryRun`: how many rows would be created / updated. */
  created: number;
  updated: number;
  errors: Array<{ row: number; reason: string }>;
}

export interface HrLeaveType {
  id: string;
  name: string;
  color: string | null;
  isPaid: boolean;
  requiresApproval: boolean;
  defaultAllowanceDays: number | null;
  /** A request longer than what is left of the allowance: `allow` with a warning, or `block`. */
  overAllowance: HrLeaveOverAllowance;
  isActive: boolean;
}

export type HrLeaveOverAllowance = 'allow' | 'block';

export interface HrLeaveBalance {
  leaveTypeId: string;
  name: string;
  color: string | null;
  isPaid: boolean;
  overAllowance: HrLeaveOverAllowance;
  allowance: number | null;
  /** The leave type's yearly default before pro-rating; equals `allowance` unless `prorated`. */
  fullAllowance: number | null;
  /** The default allowance was cut to the part of the year the employee works (start or end date inside it). */
  prorated: boolean;
  used: number;
  pending: number;
  remaining: number | null;
}

export interface HrLeaveRequest {
  id: string;
  employeeId: string;
  employeeName: string;
  leaveTypeId: string;
  leaveTypeName: string | null;
  leaveTypeColor: string | null;
  startDate: string;
  endDate: string;
  days: number;
  reason: string | null;
  status: HrLeaveStatus;
  requestedBy: string | null;
  reviewedBy: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  createdAt: string;
}

/** A sick report as the back office sees it. */
export interface HrAbsence {
  id: string;
  employeeId: string;
  employeeName: string;
  departmentName: string | null;
  /** First sick day. */
  startDate: string;
  /** Last sick day, inclusive; null while the employee is still absent. */
  endDate: string | null;
  firstDay: HrAbsenceFirstDay;
  note: string | null;
  status: HrAbsenceStatus;
  /** Mon–Fri days so far; a half first day counts as half. */
  days: number;
  /** The employee's previous report ended less than four weeks before this one began. */
  relapse: boolean;
  /** Filed by the employee; otherwise `reportedByName` is who filed it for them. */
  reportedBySelf: boolean;
  reportedByName: string | null;
  recoveredReportedAt: string | null;
  createdAt: string;
}

export interface HrAbsenceListParams {
  status?: HrAbsenceStatus;
  employeeId?: string;
  departmentId?: string;
  /** `from` / `to` (YYYY-MM-DD): absences that touch the period, ongoing ones included. */
  from?: string;
  to?: string;
  limit?: number;
  cursor?: string;
}

/** An expense declaration. The receipt itself is fetched with `declarationReceipt`. */
export interface HrDeclaration {
  id: string;
  employeeId: string;
  expenseDate: string;
  category: HrDeclarationCategory;
  description: string;
  /** Major units, two decimals. */
  amount: number;
  currency: string;
  /** The WeldFlow project the expense counts toward (FLOW-019); set by HR. */
  projectId?: string | null;
  status: HrDeclarationStatus;
  hasReceipt: boolean;
  receiptFileName: string | null;
  receiptContentType: string | null;
  receiptSize: number | null;
  submittedBy: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  paidBy: string | null;
  paidAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface HrDeclarationListItem extends HrDeclaration {
  employeeName: string;
  reviewedByName: string | null;
}

export interface HrCoachingActionItem {
  id: string;
  text: string;
  done: boolean;
}

export interface HrCoachingLog {
  id: string;
  employeeId: string;
  employeeName?: string;
  companyId: string | null;
  companyName?: string | null;
  coachUserId: string | null;
  coachName: string | null;
  sessionDate: string;
  category: HrCoachingCategory;
  topic: string;
  notes: string | null;
  actionItems: HrCoachingActionItem[];
  followUpDate: string | null;
  status: HrCoachingStatus;
  visibility: HrVisibility;
  acknowledgedAt: string | null;
  employeeComment: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface HrEvaluationCriterion {
  id: string;
  label: string;
  description?: string | null;
  weight: number;
  maxScore: number;
}

export interface HrEvaluationScore {
  criterionId: string;
  score: number;
  comment?: string | null;
}

export interface HrEvaluationForm {
  id: string;
  name: string;
  description: string | null;
  criteria: HrEvaluationCriterion[];
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface HrEvaluation {
  id: string;
  employeeId: string;
  employeeName?: string;
  formId: string;
  formName?: string | null;
  companyId: string | null;
  companyName?: string | null;
  evaluatorUserId: string | null;
  evaluatorName: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  criteria: HrEvaluationCriterion[];
  scores: HrEvaluationScore[];
  overallScore: number | null;
  summary: string | null;
  status: HrEvaluationStatus;
  sharedWithClient: boolean;
  submittedAt: string | null;
  acknowledgedAt: string | null;
  employeeComment: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface HrKpiDefinition {
  id: string;
  name: string;
  description: string | null;
  unit: HrKpiUnit;
  direction: HrKpiDirection;
  target: number | null;
  companyId: string | null;
  companyName: string | null;
  isActive: boolean;
}

export interface HrKpiValue {
  id: string;
  kpiId: string;
  kpiName: string;
  unit: HrKpiUnit;
  direction: HrKpiDirection;
  target: number | null;
  employeeId: string;
  employeeName: string;
  companyId: string | null;
  periodStart: string;
  periodEnd: string;
  value: number;
  onTarget: boolean | null;
  source: string;
  sharedWithClient: boolean;
}

export interface HrMilestone {
  id: string;
  employeeId: string;
  employeeName?: string;
  companyId: string | null;
  companyName?: string | null;
  title: string;
  description: string | null;
  type: HrMilestoneType;
  status: HrMilestoneStatus;
  dueDate: string | null;
  achievedAt: string | null;
  sharedWithClient: boolean;
  createdAt: string;
}

/** What employees may do for themselves in My HR (WeldHR settings → Self-service). */
export interface HrSettings {
  id: string;
  employeeSelfClockIn: boolean;
  /** Clocking in or out yourself needs being at a work location. */
  clockInRequiresLocation: boolean;
  employeeLeaveRequests: boolean;
  employeeDeclarations: boolean;
  updatedAt: string;
}

export interface HrClientDetail {
  company: { id: string; name: string };
  assignments: HrAssignment[];
}

export interface HrDashboard {
  headcount: { total: number; byStatus: Record<string, number> };
  today: {
    date: string;
    clockedIn: number;
    byStatus: Record<string, number>;
    onLeave: Array<{ employeeId: string; employeeName: string; leaveTypeName: string | null; endDate: string }>;
  };
  lifecycle: {
    openTasks: number;
    overdueTasks: number;
    upcomingStarts: Array<{ id: string; displayName: string; jobTitle: string | null; startDate: string | null; status: HrEmployeeStatus }>;
  };
  pendingLeaveRequests: number;
  coachingFollowUpsDue: number;
  evaluations: {
    averageScore90d: number | null;
    recent: Array<{ id: string; employeeId: string; employeeName: string; overallScore: number | null; status: HrEvaluationStatus; submittedAt: string | null }>;
  };
  clients: HrClientAccount[];
}

/** A workspace member who can be made an employee (see `listAvailableMembers`). */
export interface HrAvailableMember {
  userId: string;
  name: string | null;
  email: string | null;
  picture: string | null;
  title: string | null;
  phone: string | null;
  memberType: 'INTERNAL' | 'EMPLOYEE';
}

// ---------------------------------------------------------------------------
// My HR — the signed-in member's own employee record (`/weldhr/me/*`);
// see services/weldhr/self-service.
// ---------------------------------------------------------------------------

export interface HrSelfProfile {
  id: string;
  displayName: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  avatarUrl: string | null;
  jobTitle: string | null;
  employeeNumber: string | null;
  status: HrEmployeeStatus;
  employmentType: HrEmploymentType;
  startDate: string | null;
  location: string | null;
  departmentName: string | null;
  manager: { displayName: string; email: string | null } | null;
  clients: HrClientRef[];
}

export interface HrSelfFeatures {
  /** Clock in/out from My HR (WeldHR settings → Self-service). */
  selfClockIn: boolean;
  /**
   * Clocking needs the device at a work location: send `location` with the
   * clock call. Absent from an API that predates it (treat as false).
   */
  clockInRequiresLocation?: boolean;
  /** Request leave from My HR (WeldHR settings → Self-service). */
  leaveRequests: boolean;
  /** Submit expense declarations from My HR (WeldHR settings → Self-service). */
  declarations: boolean;
}

export interface HrSelf {
  /** Null when the member is not linked to an employee record (or it was terminated). */
  employee: HrSelfProfile | null;
  features: HrSelfFeatures;
}

export interface HrSelfOverview {
  profile: HrSelfProfile;
  /** `shiftId`: the shift the open record is on, if any. */
  clock: { clockedIn: boolean; since: string | null; shiftId: string | null };
  upcomingShifts: Array<{ id: string; startsAt: string; endsAt: string; companyName: string | null }>;
  leaveBalances: HrLeaveBalance[];
  openTasks: number;
  toAcknowledge: { coaching: number; evaluations: number };
  latestEvaluation: { id: string; overallScore: number | null; formName: string | null; submittedAt: string | null } | null;
  milestones: { achieved: number; open: number };
  /** Absent from an API that predates them. */
  unreadAnnouncements?: number;
  /** Open shifts with a spot left that I have not signed up for. */
  openShifts?: number;
}

export interface HrSelfAttendance {
  records: Array<{
    id: string;
    date: string;
    clockIn: string | null;
    clockOut: string | null;
    breakMinutes: number | null;
    workedMinutes: number | null;
    lateMinutes: number | null;
    status: HrAttendanceStatus;
    source: string;
    approved: boolean;
    companyName: string | null;
    /** The shift it was clocked on; absent from an API that predates it. */
    shiftId?: string | null;
    notes?: string | null;
    /** What an hour paid on this day, from payroll; null when no pay is set up (or the portal asked). */
    hourlyRate?: number | null;
    currency?: string | null;
  }>;
  shifts: Array<{
    id: string;
    startsAt: string;
    endsAt: string;
    companyName: string | null;
    notes: string | null;
    /** What the shift is for ("Cashier"); the fields below are absent from an API that predates them. */
    workType?: string | null;
    /** The shift's unpaid break; both set or both null. */
    breakStartsAt?: string | null;
    breakEndsAt?: string | null;
    /** The hourly rate in force on the shift's day, as on the records. */
    hourlyRate?: number | null;
    currency?: string | null;
  }>;
  /**
   * Shifts I asked to work in the range, still waiting or turned down (an
   * approved one is in `shifts`). Absent from an API that predates them.
   */
  requests?: HrSelfShiftRequest[];
}

/** A shift I asked to work. */
export interface HrSelfShiftRequest {
  id: string;
  /** Set when it is a sign-up for an open shift; absent from an API that predates it. */
  openShiftId?: string | null;
  startsAt: string;
  endsAt: string;
  workType: string | null;
  note: string | null;
  status: HrShiftRequestStatus;
  reviewedAt: string | null;
  reviewedByName: string | null;
  reviewNote: string | null;
  createdAt: string;
}

export interface HrSelfClockResult {
  id: string;
  date: string;
  clockIn: string | null;
  clockOut: string | null;
  status: HrAttendanceStatus;
  workedMinutes: number | null;
  lateMinutes: number | null;
}

export interface HrSelfLeaveRequest {
  id: string;
  leaveTypeId: string;
  leaveTypeName: string | null;
  leaveTypeColor: string | null;
  startDate: string;
  endDate: string;
  days: number;
  reason: string | null;
  status: HrLeaveStatus;
  reviewNote: string | null;
  reviewedAt: string | null;
  /** Who reviewed it and when it was asked for; absent from an API that predates them. */
  reviewedByName?: string | null;
  createdAt?: string;
}

export interface HrSelfLeave {
  types: Array<{ id: string; name: string; color: string | null; requiresApproval: boolean }>;
  balances: HrLeaveBalance[];
  requests: HrSelfLeaveRequest[];
}

export interface HrSelfAbsence {
  id: string;
  startDate: string;
  endDate: string | null;
  firstDay: HrAbsenceFirstDay;
  note: string | null;
  status: HrAbsenceStatus;
  days: number;
  createdAt: string;
}

export interface HrSelfAbsences {
  /** The report that is still open, if the employee is reported sick. */
  current: HrSelfAbsence | null;
  history: HrSelfAbsence[];
}

export interface HrSelfDeclaration {
  id: string;
  expenseDate: string;
  category: HrDeclarationCategory;
  description: string;
  amount: number;
  currency: string;
  status: HrDeclarationStatus;
  hasReceipt: boolean;
  receiptFileName: string | null;
  reviewNote: string | null;
  reviewedAt: string | null;
  paidAt: string | null;
  createdAt: string;
}

export interface HrSelfDeclarations {
  declarations: HrSelfDeclaration[];
  /** Money still outstanding, per currency: awaiting a decision, and approved but not yet paid. */
  open: Array<{ currency: string; pending: number; approved: number }>;
}

export interface HrSelfTask {
  id: string;
  title: string;
  description: string | null;
  dueDate: string | null;
  assigneeRole: HrAssigneeRole;
  completedAt: string | null;
  /** Only tasks assigned to the employee role, on a checklist still in progress. */
  canComplete: boolean;
  checklistName: string;
  checklistKind: 'onboarding' | 'offboarding';
}

export interface HrSelfCoachingLog {
  id: string;
  sessionDate: string;
  category: HrCoachingCategory;
  topic: string;
  notes: string | null;
  actionItems: HrCoachingActionItem[];
  followUpDate: string | null;
  status: HrCoachingStatus;
  coachName: string | null;
  acknowledgedAt: string | null;
  employeeComment: string | null;
}

export interface HrSelfEvaluation {
  id: string;
  formName: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  criteria: HrEvaluationCriterion[];
  scores: HrEvaluationScore[];
  overallScore: number | null;
  summary: string | null;
  status: HrEvaluationStatus;
  evaluatorName: string | null;
  submittedAt: string | null;
  acknowledgedAt: string | null;
  employeeComment: string | null;
}

export interface HrSelfPerformance {
  kpis: Array<{
    id: string;
    kpiId: string;
    kpiName: string;
    unit: HrKpiUnit;
    direction: HrKpiDirection;
    target: number | null;
    value: number;
    onTarget: boolean | null;
    periodStart: string;
    periodEnd: string;
  }>;
  milestones: Array<{
    id: string;
    title: string;
    description: string | null;
    type: HrMilestoneType;
    status: HrMilestoneStatus;
    dueDate: string | null;
    achievedAt: string | null;
    companyName: string | null;
  }>;
}

export interface HrSelfAcknowledgeResult {
  id: string;
  acknowledgedAt: string | null;
  status: string;
}

export interface HrEmployeeListParams {
  search?: string;
  status?: string;
  departmentId?: string;
  managerId?: string;
  companyId?: string;
  /** `<slug>:<value>` of a custom field; an employee matches all of them. */
  customFilter?: string[];
  limit?: number;
  cursor?: string;
}

export interface HrAttendanceListParams {
  employeeId?: string;
  companyId?: string;
  from?: string;
  to?: string;
  status?: string;
  unapproved?: boolean;
  limit?: number;
  cursor?: string;
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

const base = '/weldhr';

function qs(params: object): string {
  return buildQueryString(params as Record<string, unknown>);
}

/** The employee list's query: `customFilter` is repeated, once per filter. */
function employeeQuery({ customFilter = [], ...params }: HrEmployeeListParams): string {
  const query = new URLSearchParams(qs(params));
  for (const filter of customFilter) query.append('customFilter', filter);
  const text = query.toString();
  return text ? `?${text}` : '';
}

function receiptForm(file: File): FormData {
  const form = new FormData();
  form.append('file', file);
  return form;
}

export function createWeldHrApi(api: ClientApi) {
  return {
    dashboard(): Promise<DataResponse<HrDashboard>> {
      return api.get(`${base}/dashboard`);
    },

    // Employees --------------------------------------------------------------
    listEmployees(params: HrEmployeeListParams = {}): Promise<ListResponse<HrEmployeeListItem>> {
      return api.get(`${base}/employees${employeeQuery(params)}`);
    },
    getEmployee(id: string): Promise<DataResponse<HrEmployeeDetail>> {
      return api.get(`${base}/employees/${id}`);
    },
    createEmployee(body: CreateHrEmployeeInput): Promise<DataResponse<HrEmployee>> {
      return api.post(`${base}/employees`, body);
    },
    createEmployeeFromMember(body: CreateHrEmployeeFromMemberInput): Promise<DataResponse<HrEmployee>> {
      return api.post(`${base}/employees/from-member`, body);
    },
    uploadCustomFieldFile(employeeId: string, fieldId: string, file: File): Promise<DataResponse<HrCustomFieldFile>> {
      return api.postForm(`${base}/employees/${employeeId}/custom-fields/${fieldId}/file`, receiptForm(file));
    },
    customFieldFile(employeeId: string, fieldId: string): Promise<Response> {
      return api.getRaw(`${base}/employees/${employeeId}/custom-fields/${fieldId}/file`);
    },

    // Custom fields ----------------------------------------------------------
    listCustomFields(): Promise<DataResponse<HrCustomField[]>> {
      return api.get(`${base}/custom-fields`);
    },
    createCustomField(body: CreateHrCustomFieldInput): Promise<DataResponse<HrCustomField>> {
      return api.post(`${base}/custom-fields`, body);
    },
    updateCustomField(id: string, body: UpdateHrCustomFieldInput): Promise<DataResponse<HrCustomField>> {
      return api.patch(`${base}/custom-fields/${id}`, body);
    },
    /** Erases the field with every value and file in it. */
    deleteCustomField(id: string): Promise<void> {
      return api.delete(`${base}/custom-fields/${id}`);
    },
    /** Every field that isn't archived, in the order to show them. */
    reorderCustomFields(ids: string[]): Promise<void> {
      return api.put(`${base}/custom-fields/reorder`, { ids });
    },
    /** How many employees have something in the field. */
    customFieldUsage(id: string): Promise<DataResponse<{ employees: number }>> {
      return api.get(`${base}/custom-fields/${id}/usage`);
    },

    /** Active INTERNAL / EMPLOYEE members not yet linked to an employee. */
    listAvailableMembers(params: { search?: string; userId?: string; limit?: number } = {}): Promise<DataResponse<HrAvailableMember[]>> {
      return api.get(`${base}/employees/available-members${qs(params)}`);
    },
    updateEmployee(id: string, body: UpdateHrEmployeeInput): Promise<DataResponse<HrEmployee>> {
      return api.patch(`${base}/employees/${id}`, body);
    },
    deleteEmployee(id: string): Promise<void> {
      return api.delete(`${base}/employees/${id}`);
    },
    /** Requires `employees:sensitive`. Audited. */
    getSensitive(id: string): Promise<DataResponse<HrEmployeeSensitive>> {
      return api.get(`${base}/employees/${id}/sensitive`);
    },
    updateSensitive(id: string, body: HrEmployeeSensitiveInput): Promise<DataResponse<HrEmployeeSensitive>> {
      return api.put(`${base}/employees/${id}/sensitive`, body);
    },
    orgChart(): Promise<DataResponse<HrOrgChartNode[]>> {
      return api.get(`${base}/org-chart`);
    },

    // Departments ------------------------------------------------------------
    listDepartments(): Promise<DataResponse<HrDepartment[]>> {
      return api.get(`${base}/departments`);
    },
    createDepartment(body: CreateHrDepartmentInput): Promise<DataResponse<HrDepartment>> {
      return api.post(`${base}/departments`, body);
    },
    updateDepartment(id: string, body: Partial<CreateHrDepartmentInput>): Promise<DataResponse<HrDepartment>> {
      return api.patch(`${base}/departments/${id}`, body);
    },
    deleteDepartment(id: string): Promise<void> {
      return api.delete(`${base}/departments/${id}`);
    },

    // Assignments & clients --------------------------------------------------
    listAssignments(params: { employeeId?: string; companyId?: string; active?: boolean } = {}): Promise<DataResponse<HrAssignment[]>> {
      return api.get(`${base}/assignments${qs(params)}`);
    },
    createAssignment(body: CreateHrAssignmentInput): Promise<DataResponse<HrAssignment>> {
      return api.post(`${base}/assignments`, body);
    },
    updateAssignment(id: string, body: UpdateHrAssignmentInput): Promise<DataResponse<HrAssignment>> {
      return api.patch(`${base}/assignments/${id}`, body);
    },
    deleteAssignment(id: string): Promise<void> {
      return api.delete(`${base}/assignments/${id}`);
    },
    listClients(): Promise<DataResponse<HrClientAccount[]>> {
      return api.get(`${base}/clients`);
    },
    getClient(companyId: string): Promise<DataResponse<HrClientDetail>> {
      return api.get(`${base}/clients/${companyId}`);
    },

    // Lifecycle --------------------------------------------------------------
    listChecklistTemplates(kind?: 'onboarding' | 'offboarding'): Promise<DataResponse<HrChecklistTemplate[]>> {
      return api.get(`${base}/checklist-templates${qs({ kind })}`);
    },
    createChecklistTemplate(body: CreateHrChecklistTemplateInput): Promise<DataResponse<HrChecklistTemplate>> {
      return api.post(`${base}/checklist-templates`, body);
    },
    updateChecklistTemplate(id: string, body: Partial<CreateHrChecklistTemplateInput>): Promise<DataResponse<HrChecklistTemplate>> {
      return api.patch(`${base}/checklist-templates/${id}`, body);
    },
    deleteChecklistTemplate(id: string): Promise<void> {
      return api.delete(`${base}/checklist-templates/${id}`);
    },
    listChecklists(params: { employeeId?: string; status?: string; kind?: string } = {}): Promise<DataResponse<HrChecklist[]>> {
      return api.get(`${base}/checklists${qs(params)}`);
    },
    startChecklist(body: { employeeId: string; templateId: string; anchorDate?: string }): Promise<DataResponse<HrChecklist>> {
      return api.post(`${base}/checklists`, body);
    },
    cancelChecklist(id: string): Promise<DataResponse<HrChecklist>> {
      return api.post(`${base}/checklists/${id}/cancel`, {});
    },
    deleteChecklist(id: string): Promise<void> {
      return api.delete(`${base}/checklists/${id}`);
    },
    addChecklistTask(checklistId: string, body: CreateHrChecklistTaskInput): Promise<DataResponse<HrChecklistTask>> {
      return api.post(`${base}/checklists/${checklistId}/tasks`, body);
    },
    updateChecklistTask(
      taskId: string,
      body: UpdateHrChecklistTaskInput,
    ): Promise<DataResponse<{ task: HrChecklistTask; outcome: HrChecklistOutcome }>> {
      return api.patch(`${base}/checklists/tasks/${taskId}`, body);
    },
    deleteChecklistTask(taskId: string): Promise<void> {
      return api.delete(`${base}/checklists/tasks/${taskId}`);
    },

    // Shifts & attendance ----------------------------------------------------
    listShifts(params: { from?: string; to?: string; employeeId?: string; companyId?: string } = {}): Promise<DataResponse<HrShift[]>> {
      return api.get(`${base}/shifts${qs(params)}`);
    },
    createShift(body: CreateHrShiftInput): Promise<DataResponse<HrShift>> {
      return api.post(`${base}/shifts`, body);
    },
    updateShift(id: string, body: Partial<Omit<CreateHrShiftInput, 'employeeId'>>): Promise<DataResponse<HrShift>> {
      return api.patch(`${base}/shifts/${id}`, body);
    },
    deleteShift(id: string): Promise<void> {
      return api.delete(`${base}/shifts/${id}`);
    },
    listAttendance(params: HrAttendanceListParams = {}): Promise<ListResponse<HrAttendanceRecord>> {
      return api.get(`${base}/attendance${qs(params)}`);
    },
    attendanceSummary(params: { from?: string; to?: string; employeeId?: string; companyId?: string } = {}): Promise<DataResponse<HrAttendanceSummary>> {
      return api.get(`${base}/attendance/summary${qs(params)}`);
    },
    createAttendance(body: CreateHrAttendanceInput): Promise<DataResponse<HrAttendanceRecord>> {
      return api.post(`${base}/attendance`, body);
    },
    updateAttendance(id: string, body: UpdateHrAttendanceInput): Promise<DataResponse<HrAttendanceRecord>> {
      return api.patch(`${base}/attendance/${id}`, body);
    },
    deleteAttendance(id: string): Promise<void> {
      return api.delete(`${base}/attendance/${id}`);
    },
    approveAttendance(ids: string[]): Promise<DataResponse<{ approved: number }>> {
      return api.post(`${base}/attendance/approve`, { ids });
    },
    importAttendance(body: ImportHrAttendanceInput): Promise<DataResponse<HrImportResult>> {
      return api.post(`${base}/attendance/import`, body);
    },

    // Leave ------------------------------------------------------------------
    listLeaveTypes(includeInactive = false): Promise<DataResponse<HrLeaveType[]>> {
      return api.get(`${base}/leave-types${qs({ includeInactive: includeInactive || undefined })}`);
    },
    createLeaveType(body: CreateHrLeaveTypeInput): Promise<DataResponse<HrLeaveType>> {
      return api.post(`${base}/leave-types`, body);
    },
    updateLeaveType(id: string, body: Partial<CreateHrLeaveTypeInput>): Promise<DataResponse<HrLeaveType>> {
      return api.patch(`${base}/leave-types/${id}`, body);
    },
    deleteLeaveType(id: string): Promise<DataResponse<{ archived: boolean }>> {
      return api.delete(`${base}/leave-types/${id}`);
    },
    leaveBalances(employeeId: string, year?: number): Promise<DataResponse<HrLeaveBalance[]>> {
      return api.get(`${base}/leave-allowances/balances/${employeeId}${qs({ year })}`);
    },
    /** `days: null` takes the employee's own allowance away: back to the leave type's default. */
    setLeaveAllowance(body: { employeeId: string; leaveTypeId: string; year: number; days: number | null }): Promise<DataResponse<unknown>> {
      return api.put(`${base}/leave-allowances`, body);
    },
    // Sick reports ----------------------------------------------------------
    listAbsences(params: HrAbsenceListParams = {}): Promise<ListResponse<HrAbsence>> {
      return api.get(`${base}/absences${qs(params)}`);
    },
    createAbsence(body: CreateHrAbsenceInput): Promise<DataResponse<{ id: string }>> {
      return api.post(`${base}/absences`, body);
    },
    updateAbsence(id: string, body: UpdateHrAbsenceInput): Promise<DataResponse<{ id: string }>> {
      return api.patch(`${base}/absences/${id}`, body);
    },
    recoverAbsence(id: string, body: RecoverHrAbsenceInput): Promise<DataResponse<{ id: string }>> {
      return api.post(`${base}/absences/${id}/recover`, body);
    },
    deleteAbsence(id: string): Promise<void> {
      return api.delete(`${base}/absences/${id}`);
    },

    listLeaveRequests(params: { employeeId?: string; status?: string; from?: string; to?: string } = {}): Promise<DataResponse<HrLeaveRequest[]>> {
      return api.get(`${base}/leave-requests${qs(params)}`);
    },
    createLeaveRequest(body: CreateHrLeaveRequestInput): Promise<DataResponse<HrLeaveRequest>> {
      return api.post(`${base}/leave-requests`, body);
    },
    reviewLeaveRequest(id: string, body: ReviewHrLeaveRequestInput): Promise<DataResponse<HrLeaveRequest>> {
      return api.post(`${base}/leave-requests/${id}/review`, body);
    },
    cancelLeaveRequest(id: string): Promise<DataResponse<HrLeaveRequest>> {
      return api.post(`${base}/leave-requests/${id}/cancel`, {});
    },
    deleteLeaveRequest(id: string): Promise<void> {
      return api.delete(`${base}/leave-requests/${id}`);
    },

    // Shift requests (employees asking to work a shift) ------------------------
    listShiftRequests(params: { employeeId?: string; status?: string; from?: string; to?: string } = {}): Promise<DataResponse<HrShiftRequest[]>> {
      return api.get(`${base}/shift-requests${qs(params)}`);
    },
    reviewShiftRequest(id: string, body: ReviewHrShiftRequestInput): Promise<DataResponse<HrShiftRequest>> {
      return api.post(`${base}/shift-requests/${id}/review`, body);
    },

    // Open shifts (sign-ups are shift requests with `openShiftId`) -----------
    listOpenShifts(params: { from?: string; to?: string; status?: string } = {}): Promise<DataResponse<HrOpenShift[]>> {
      return api.get(`${base}/open-shifts${qs(params)}`);
    },
    createOpenShift(body: CreateHrOpenShiftInput): Promise<DataResponse<HrOpenShift>> {
      return api.post(`${base}/open-shifts`, body);
    },
    updateOpenShift(id: string, body: UpdateHrOpenShiftInput): Promise<DataResponse<HrOpenShift>> {
      return api.patch(`${base}/open-shifts/${id}`, body);
    },
    /** Withdraw it: waiting sign-ups are cancelled, people already on it keep their shift. */
    cancelOpenShift(id: string): Promise<DataResponse<HrOpenShift>> {
      return api.post(`${base}/open-shifts/${id}/cancel`, {});
    },

    // Work locations ---------------------------------------------------------
    listWorkLocations(params: { includeInactive?: boolean } = {}): Promise<DataResponse<HrWorkLocation[]>> {
      return api.get(`${base}/work-locations${qs({ includeInactive: params.includeInactive ? 'true' : undefined })}`);
    },
    createWorkLocation(body: CreateHrWorkLocationInput): Promise<DataResponse<HrWorkLocation>> {
      return api.post(`${base}/work-locations`, body);
    },
    updateWorkLocation(id: string, body: UpdateHrWorkLocationInput): Promise<DataResponse<HrWorkLocation>> {
      return api.patch(`${base}/work-locations/${id}`, body);
    },
    deleteWorkLocation(id: string): Promise<void> {
      return api.delete(`${base}/work-locations/${id}`);
    },

    // Announcements ----------------------------------------------------------
    listAnnouncements(): Promise<DataResponse<HrAnnouncement[]>> {
      return api.get(`${base}/announcements`);
    },
    createAnnouncement(body: CreateHrAnnouncementInput): Promise<DataResponse<HrAnnouncement>> {
      return api.post(`${base}/announcements`, body);
    },
    updateAnnouncement(id: string, body: UpdateHrAnnouncementInput): Promise<DataResponse<HrAnnouncement>> {
      return api.patch(`${base}/announcements/${id}`, body);
    },
    deleteAnnouncement(id: string): Promise<void> {
      return api.delete(`${base}/announcements/${id}`);
    },
    announcementReads(id: string): Promise<DataResponse<HrAnnouncementRead[]>> {
      return api.get(`${base}/announcements/${id}/reads`);
    },

    // Declarations -----------------------------------------------------------
    listDeclarations(params: { employeeId?: string; status?: string; category?: string; from?: string; to?: string } = {}): Promise<DataResponse<HrDeclarationListItem[]>> {
      return api.get(`${base}/declarations${qs(params)}`);
    },
    createDeclaration(body: CreateHrDeclarationInput): Promise<DataResponse<HrDeclaration>> {
      return api.post(`${base}/declarations`, body);
    },
    updateDeclaration(id: string, body: UpdateHrDeclarationInput): Promise<DataResponse<HrDeclaration>> {
      return api.patch(`${base}/declarations/${id}`, body);
    },
    reviewDeclaration(id: string, body: ReviewHrDeclarationInput): Promise<DataResponse<HrDeclaration>> {
      return api.post(`${base}/declarations/${id}/review`, body);
    },
    markDeclarationPaid(id: string): Promise<DataResponse<HrDeclaration>> {
      return api.post(`${base}/declarations/${id}/pay`, {});
    },
    cancelDeclaration(id: string): Promise<DataResponse<HrDeclaration>> {
      return api.post(`${base}/declarations/${id}/cancel`, {});
    },
    deleteDeclaration(id: string): Promise<void> {
      return api.delete(`${base}/declarations/${id}`);
    },
    uploadDeclarationReceipt(id: string, file: File): Promise<DataResponse<HrDeclaration>> {
      return api.postForm(`${base}/declarations/${id}/receipt`, receiptForm(file));
    },
    /** The receipt file itself; the caller reads it as a blob. */
    declarationReceipt(id: string): Promise<Response> {
      return api.getRaw(`${base}/declarations/${id}/receipt`);
    },

    // Coaching ---------------------------------------------------------------
    listCoaching(params: { employeeId?: string; companyId?: string; status?: string; category?: string; from?: string; to?: string; followUpDue?: boolean } = {}): Promise<DataResponse<HrCoachingLog[]>> {
      return api.get(`${base}/coaching${qs(params)}`);
    },
    createCoaching(body: CreateHrCoachingLogInput): Promise<DataResponse<HrCoachingLog>> {
      return api.post(`${base}/coaching`, body);
    },
    updateCoaching(id: string, body: UpdateHrCoachingLogInput): Promise<DataResponse<HrCoachingLog>> {
      return api.patch(`${base}/coaching/${id}`, body);
    },
    deleteCoaching(id: string): Promise<void> {
      return api.delete(`${base}/coaching/${id}`);
    },

    // Evaluations ------------------------------------------------------------
    listEvaluationForms(activeOnly = false): Promise<DataResponse<HrEvaluationForm[]>> {
      return api.get(`${base}/evaluation-forms${qs({ activeOnly: activeOnly || undefined })}`);
    },
    createEvaluationForm(body: CreateHrEvaluationFormInput): Promise<DataResponse<HrEvaluationForm>> {
      return api.post(`${base}/evaluation-forms`, body);
    },
    updateEvaluationForm(id: string, body: Partial<CreateHrEvaluationFormInput>): Promise<DataResponse<HrEvaluationForm>> {
      return api.patch(`${base}/evaluation-forms/${id}`, body);
    },
    deleteEvaluationForm(id: string): Promise<void> {
      return api.delete(`${base}/evaluation-forms/${id}`);
    },
    listEvaluations(params: { employeeId?: string; companyId?: string; status?: string; formId?: string; from?: string; to?: string } = {}): Promise<DataResponse<HrEvaluation[]>> {
      return api.get(`${base}/evaluations${qs(params)}`);
    },
    getEvaluation(id: string): Promise<DataResponse<HrEvaluation>> {
      return api.get(`${base}/evaluations/${id}`);
    },
    createEvaluation(body: CreateHrEvaluationInput): Promise<DataResponse<HrEvaluation>> {
      return api.post(`${base}/evaluations`, body);
    },
    updateEvaluation(id: string, body: UpdateHrEvaluationInput): Promise<DataResponse<HrEvaluation>> {
      return api.patch(`${base}/evaluations/${id}`, body);
    },
    deleteEvaluation(id: string): Promise<void> {
      return api.delete(`${base}/evaluations/${id}`);
    },

    // KPIs -------------------------------------------------------------------
    listKpis(params: { companyId?: string; includeInactive?: boolean } = {}): Promise<DataResponse<HrKpiDefinition[]>> {
      return api.get(`${base}/kpis${qs(params)}`);
    },
    createKpi(body: CreateHrKpiDefinitionInput): Promise<DataResponse<HrKpiDefinition>> {
      return api.post(`${base}/kpis`, body);
    },
    updateKpi(id: string, body: Partial<CreateHrKpiDefinitionInput>): Promise<DataResponse<HrKpiDefinition>> {
      return api.patch(`${base}/kpis/${id}`, body);
    },
    deleteKpi(id: string): Promise<DataResponse<{ archived: boolean }>> {
      return api.delete(`${base}/kpis/${id}`);
    },
    listKpiValues(params: { employeeId?: string; kpiId?: string; companyId?: string; from?: string; to?: string } = {}): Promise<DataResponse<HrKpiValue[]>> {
      return api.get(`${base}/kpi-values${qs(params)}`);
    },
    createKpiValue(body: CreateHrKpiValueInput): Promise<DataResponse<HrKpiValue>> {
      return api.post(`${base}/kpi-values`, body);
    },
    updateKpiValue(id: string, body: Partial<Omit<CreateHrKpiValueInput, 'kpiId' | 'employeeId'>>): Promise<DataResponse<HrKpiValue>> {
      return api.patch(`${base}/kpi-values/${id}`, body);
    },
    deleteKpiValue(id: string): Promise<void> {
      return api.delete(`${base}/kpi-values/${id}`);
    },
    importKpiValues(body: ImportHrKpiValuesInput): Promise<DataResponse<HrImportResult>> {
      return api.post(`${base}/kpi-values/import`, body);
    },

    // Milestones -------------------------------------------------------------
    listMilestones(params: { employeeId?: string; companyId?: string; status?: string } = {}): Promise<DataResponse<HrMilestone[]>> {
      return api.get(`${base}/milestones${qs(params)}`);
    },
    createMilestone(body: CreateHrMilestoneInput): Promise<DataResponse<HrMilestone>> {
      return api.post(`${base}/milestones`, body);
    },
    updateMilestone(id: string, body: UpdateHrMilestoneInput): Promise<DataResponse<HrMilestone>> {
      return api.patch(`${base}/milestones/${id}`, body);
    },
    deleteMilestone(id: string): Promise<void> {
      return api.delete(`${base}/milestones/${id}`);
    },

    // Settings ---------------------------------------------------------------
    getSettings(): Promise<DataResponse<HrSettings>> {
      return api.get(`${base}/settings`);
    },
    updateSettings(body: UpdateHrSettingsInput): Promise<DataResponse<HrSettings>> {
      return api.put(`${base}/settings`, body);
    },

    // My HR (the caller's own employee record) -------------------------------
    me(): Promise<DataResponse<HrSelf>> {
      return api.get(`${base}/me`);
    },
    meOverview(): Promise<DataResponse<HrSelfOverview>> {
      return api.get(`${base}/me/overview`);
    },
    meCustomFields(): Promise<DataResponse<HrSelfCustomFields>> {
      return api.get(`${base}/me/custom-fields`);
    },
    meUpdateCustomFields(customFields: Record<string, unknown>): Promise<DataResponse<HrSelfCustomFields>> {
      return api.patch(`${base}/me/custom-fields`, { customFields });
    },
    meUploadCustomFieldFile(fieldId: string, file: File): Promise<DataResponse<HrCustomFieldFile>> {
      return api.postForm(`${base}/me/custom-fields/${fieldId}/file`, receiptForm(file));
    },
    meCustomFieldFile(fieldId: string): Promise<Response> {
      return api.getRaw(`${base}/me/custom-fields/${fieldId}/file`);
    },
    meAttendance(params: { from?: string; to?: string } = {}): Promise<DataResponse<HrSelfAttendance>> {
      return api.get(`${base}/me/attendance${qs(params)}`);
    },
    meClock(body: HrSelfServiceClockInput): Promise<DataResponse<HrSelfClockResult>> {
      return api.post(`${base}/me/clock`, body);
    },
    meLeave(): Promise<DataResponse<HrSelfLeave>> {
      return api.get(`${base}/me/leave`);
    },
    meAbsences(): Promise<DataResponse<HrSelfAbsences>> {
      return api.get(`${base}/me/absences`);
    },
    meReportSick(body: HrSelfServiceAbsenceInput): Promise<DataResponse<{ id: string }>> {
      return api.post(`${base}/me/absences`, body);
    },
    meReportRecovered(id: string, body: RecoverHrAbsenceInput): Promise<DataResponse<{ id: string }>> {
      return api.post(`${base}/me/absences/${id}/recover`, body);
    },
    meRequestLeave(body: HrSelfServiceLeaveRequestInput): Promise<DataResponse<HrLeaveRequest>> {
      return api.post(`${base}/me/leave`, body);
    },
    meCancelLeave(id: string): Promise<DataResponse<HrLeaveRequest>> {
      return api.post(`${base}/me/leave/${id}/cancel`, {});
    },
    meRequestShift(body: HrSelfServiceShiftRequestInput): Promise<DataResponse<HrSelfShiftRequest>> {
      return api.post(`${base}/me/shift-requests`, body);
    },
    meCancelShiftRequest(id: string): Promise<DataResponse<HrSelfShiftRequest>> {
      return api.post(`${base}/me/shift-requests/${id}/cancel`, {});
    },
    meOpenShifts(): Promise<DataResponse<HrSelfOpenShift[]>> {
      return api.get(`${base}/me/open-shifts`);
    },
    /** Sign up for an open shift; withdraw it with `meCancelShiftRequest`. */
    meSignUpForOpenShift(id: string, body: HrSelfServiceOpenShiftRequestInput = {}): Promise<DataResponse<HrSelfShiftRequest>> {
      return api.post(`${base}/me/open-shifts/${id}/sign-up`, body);
    },
    meAnnouncements(): Promise<DataResponse<HrSelfAnnouncements>> {
      return api.get(`${base}/me/announcements`);
    },
    meMarkAnnouncementRead(id: string): Promise<DataResponse<{ id: string; readAt: string }>> {
      return api.post(`${base}/me/announcements/${id}/read`, {});
    },
    meDeclarations(): Promise<DataResponse<HrSelfDeclarations>> {
      return api.get(`${base}/me/declarations`);
    },
    meCreateDeclaration(body: HrSelfServiceDeclarationInput): Promise<DataResponse<HrDeclaration>> {
      return api.post(`${base}/me/declarations`, body);
    },
    meCancelDeclaration(id: string): Promise<DataResponse<HrDeclaration>> {
      return api.post(`${base}/me/declarations/${id}/cancel`, {});
    },
    meUploadDeclarationReceipt(id: string, file: File): Promise<DataResponse<HrDeclaration>> {
      return api.postForm(`${base}/me/declarations/${id}/receipt`, receiptForm(file));
    },
    meDeclarationReceipt(id: string): Promise<Response> {
      return api.getRaw(`${base}/me/declarations/${id}/receipt`);
    },
    meTasks(): Promise<DataResponse<HrSelfTask[]>> {
      return api.get(`${base}/me/tasks`);
    },
    meCompleteTask(id: string, done = true): Promise<DataResponse<{ ok: true; checklistCompleted: boolean }>> {
      return api.post(`${base}/me/tasks/${id}/complete${done ? '' : '?undo=true'}`, {});
    },
    meCoaching(): Promise<DataResponse<HrSelfCoachingLog[]>> {
      return api.get(`${base}/me/coaching`);
    },
    meAcknowledgeCoaching(id: string, body: HrSelfServiceAcknowledgeInput = {}): Promise<DataResponse<HrSelfAcknowledgeResult>> {
      return api.post(`${base}/me/coaching/${id}/acknowledge`, body);
    },
    meEvaluations(): Promise<DataResponse<HrSelfEvaluation[]>> {
      return api.get(`${base}/me/evaluations`);
    },
    meAcknowledgeEvaluation(id: string, body: HrSelfServiceAcknowledgeInput = {}): Promise<DataResponse<HrSelfAcknowledgeResult>> {
      return api.post(`${base}/me/evaluations/${id}/acknowledge`, body);
    },
    mePerformance(): Promise<DataResponse<HrSelfPerformance>> {
      return api.get(`${base}/me/performance`);
    },
  };
}

export type WeldHrApi = ReturnType<typeof createWeldHrApi>;
