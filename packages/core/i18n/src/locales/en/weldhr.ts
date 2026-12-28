/**
 * WeldHR — employee operations and My HR.
 *
 * Split per area so each screen group owns its own file:
 *   weldhr-people.ts       dashboard, employees
 *   weldhr-time.ts         attendance, shifts, leave
 *   weldhr-declarations.ts expense declarations
 *   weldhr-payroll.ts      payroll: pay runs, payslips, filings, settings, tax forms
 *   weldhr-admin.ts        settings (departments, leave types, work locations, My HR self-service)
 *   weldhr-announcements.ts announcements from HR to employees
 *   weldhr-self.ts         My HR, the employee self-service page
 * Shared labels (status chips, pickers, generic actions) live here.
 */
import { weldhrAdmin } from './weldhr-admin';
import { weldhrAnnouncements } from './weldhr-announcements';
import { weldhrCustomFields } from './weldhr-custom-fields';
import { weldhrDeclarations } from './weldhr-declarations';
import { weldhrPayroll } from './weldhr-payroll';
import { weldhrPeople } from './weldhr-people';
import { weldhrSelf } from './weldhr-self';
import { weldhrTime } from './weldhr-time';

export const weldhr = {
  title: 'WeldHR',

  common: {
    chooseFile: 'Choose file',
    noFileChosen: 'No file chosen',
    viewAll: 'View all',
    selectEmployee: 'Select an employee',
    selectClient: 'Select a client account',
    selectContact: 'Select a contact',
    noResults: 'No results',
    noCompaniesHint: 'Client accounts are WeldCRM companies.',
    openWeldCrm: 'Add one in WeldCRM',
    save: 'Save',
    saving: 'Saving…',
    cancel: 'Cancel',
    create: 'Create',
    add: 'Add',
    edit: 'Edit',
    delete: 'Delete',
    search: 'Search',
    all: 'All',
    none: 'None',
    yes: 'Yes',
    no: 'No',
    client: 'Client account',
    date: 'Date',
    from: 'From',
    to: 'To',
    status: 'Status',
    notes: 'Notes',
    actions: 'Actions',
    loadFailed: 'Could not load this data.',
    saveFailed: 'Could not save your changes.',
    deleteFailed: 'Could not delete this item.',
    internalOnly: 'Internal only',
    noPermission: 'You do not have permission to see this.',
    dismiss: 'Dismiss',
    weekend: 'Weekend',
    weekendHelp: 'Falls on a weekend, so no working days count.',
    pickDate: 'Pick a date',
    pickTime: 'Pick a time',
    hour: 'Hour',
    minute: 'Min',
  },

  status: {
    employee: {
      onboarding: 'Onboarding',
      active: 'Active',
      on_leave: 'On leave',
      offboarding: 'Offboarding',
      terminated: 'Left',
    },
    employmentType: {
      full_time: 'Full-time',
      part_time: 'Part-time',
      contractor: 'Contractor',
      intern: 'Intern',
      temporary: 'Temporary',
    },
    attendance: {
      present: 'Present',
      late: 'Late',
      absent: 'Absent',
      excused: 'Excused',
      remote: 'Remote',
      half_day: 'Half day',
    },
    absence: {
      ongoing: 'Sick',
      completed: 'Recovered',
    },
    leave: {
      pending: 'Pending',
      approved: 'Approved',
      rejected: 'Rejected',
      cancelled: 'Cancelled',
    },
    shiftRequest: {
      pending: 'Pending',
      approved: 'Approved',
      rejected: 'Declined',
      cancelled: 'Withdrawn',
    },
    openShift: {
      open: 'Open',
      full: 'Full',
      cancelled: 'Withdrawn',
    },
    declaration: {
      pending: 'Pending',
      approved: 'Approved',
      rejected: 'Rejected',
      paid: 'Paid',
      cancelled: 'Cancelled',
    },
    coaching: {
      open: 'Open',
      acknowledged: 'Acknowledged',
      closed: 'Closed',
    },
    coachingCategory: {
      performance: 'Performance',
      quality: 'Quality',
      behavior: 'Behaviour',
      attendance: 'Attendance',
      development: 'Development',
      recognition: 'Recognition',
    },
    visibility: {
      internal: 'Internal only',
      employee: 'Employee',
      client: 'Employee and client',
    },
    evaluation: {
      draft: 'Draft',
      submitted: 'Submitted',
      acknowledged: 'Acknowledged',
    },
    milestone: {
      planned: 'Planned',
      in_progress: 'In progress',
      achieved: 'Achieved',
      missed: 'Missed',
    },
    milestoneType: {
      goal: 'Goal',
      milestone: 'Milestone',
      certification: 'Certification',
    },
    checklist: {
      in_progress: 'In progress',
      completed: 'Completed',
      cancelled: 'Cancelled',
    },
    checklistKind: {
      onboarding: 'Onboarding',
      offboarding: 'Offboarding',
    },
    assigneeRole: {
      hr: 'HR',
      manager: 'Manager',
      it: 'IT',
      employee: 'Employee',
      other: 'Other',
    },
    kpiUnit: {
      number: 'Number',
      percent: 'Percent',
      seconds: 'Seconds',
      minutes: 'Minutes',
      currency: 'Currency',
    },
    kpiDirection: {
      higher_better: 'Higher is better',
      lower_better: 'Lower is better',
    },
  },

  ...weldhrPeople,
  ...weldhrTime,
  ...weldhrDeclarations,
  ...weldhrPayroll,
  ...weldhrAdmin,
  ...weldhrAnnouncements,
  ...weldhrSelf,
  ...weldhrCustomFields,
};
