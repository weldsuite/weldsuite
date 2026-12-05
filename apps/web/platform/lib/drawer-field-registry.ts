/**
 * Which fields each detail drawer can show or hide. Labels are not stored here:
 * they live in `t.platformShell.drawerFields[<registry key>]` and are resolved
 * where the field list is rendered (see `useDrawerFieldVisibility`).
 */
export interface DrawerFieldDefinition {
  id: string;
  label: string;
  defaultVisible: boolean;
  required?: boolean;
}

export type DrawerFieldSpec = Omit<DrawerFieldDefinition, 'label'>;

export interface DrawerFieldConfig {
  panelName: string;
  fields: DrawerFieldSpec[];
}

export const drawerFieldRegistry: Record<string, DrawerFieldConfig> = {
  'contact-detail': {
    panelName: 'panel:contact-detail',
    fields: [
      { id: 'email', defaultVisible: true },
      { id: 'phone', defaultVisible: true },
      { id: 'company', defaultVisible: true },
      { id: 'status', defaultVisible: true },
      { id: 'jobTitle', defaultVisible: false },
      { id: 'department', defaultVisible: false },
      { id: 'location', defaultVisible: false },
      { id: 'lastContact', defaultVisible: false },
      { id: 'notes', defaultVisible: false },
    ],
  },
  'customer-detail': {
    panelName: 'panel:customer-detail',
    fields: [
      { id: 'overview', defaultVisible: true, required: true },
      { id: 'activity', defaultVisible: true },
      { id: 'contacts', defaultVisible: true },
      { id: 'emails', defaultVisible: true },
      { id: 'deals', defaultVisible: true },
      { id: 'calls', defaultVisible: false },
      { id: 'notes', defaultVisible: false },
      { id: 'meetings', defaultVisible: false },
      { id: 'tasks', defaultVisible: false },
      { id: 'files', defaultVisible: false },
      { id: 'audit', defaultVisible: false },
    ],
  },
  'team-member-detail-panel': {
    panelName: 'panel:team-member-detail-panel:v2',
    fields: [
      { id: 'profile', defaultVisible: true, required: true },
      { id: 'messages', defaultVisible: true },
      { id: 'common', defaultVisible: true },
      { id: 'activity', defaultVisible: false },
      { id: 'permissions', defaultVisible: false },
    ],
  },
  'domain-detail-panel': {
    panelName: 'panel:domain-detail-panel',
    fields: [
      { id: 'details', defaultVisible: true, required: true },
      { id: 'nameservers', defaultVisible: true },
      { id: 'settings', defaultVisible: true },
      { id: 'history', defaultVisible: true },
    ],
  },
  'task-detail': {
    panelName: 'panel:task-detail',
    fields: [
      { id: 'number', defaultVisible: true },
      { id: 'status', defaultVisible: true, required: true },
      { id: 'priority', defaultVisible: true },
      { id: 'assignee', defaultVisible: true },
      { id: 'dueDate', defaultVisible: true },
      { id: 'duration', defaultVisible: true },
      { id: 'subtasks', defaultVisible: true },
      { id: 'labels', defaultVisible: true },
      { id: 'company', defaultVisible: false },
      { id: 'repeat', defaultVisible: true },
      { id: 'dependencies', defaultVisible: false },
      { id: 'attachments', defaultVisible: false },
      { id: 'created', defaultVisible: false },
    ],
  },
  'project-detail': {
    panelName: 'panel:project-detail',
    fields: [
      { id: 'status', defaultVisible: true, required: true },
      { id: 'priority', defaultVisible: true },
      { id: 'health', defaultVisible: true },
      { id: 'progress', defaultVisible: true },
      { id: 'manager', defaultVisible: true },
      { id: 'customer', defaultVisible: true },
      { id: 'startDate', defaultVisible: true },
      { id: 'endDate', defaultVisible: true },
      { id: 'tasksSummary', defaultVisible: true },
      { id: 'milestonesSummary', defaultVisible: false },
      { id: 'budgetHours', defaultVisible: true },
      { id: 'budgetAmount', defaultVisible: false },
      { id: 'hourlyRate', defaultVisible: false },
      { id: 'type', defaultVisible: false },
      { id: 'methodology', defaultVisible: false },
      { id: 'visibility', defaultVisible: false },
      { id: 'members', defaultVisible: true },
      { id: 'tasksList', defaultVisible: false },
    ],
  },
  'helpdesk-contact-detail': {
    panelName: 'panel:helpdesk-contact-detail',
    fields: [
      { id: 'firstName', defaultVisible: true, required: true },
      { id: 'lastName', defaultVisible: true, required: true },
      { id: 'email', defaultVisible: true },
      { id: 'phone', defaultVisible: true },
      { id: 'mobile', defaultVisible: true },
      { id: 'notes', defaultVisible: false },
      { id: 'location', defaultVisible: true },
      { id: 'timezone', defaultVisible: false },
      { id: 'tags', defaultVisible: true },
    ],
  },
  'customer-sidebar-fields': {
    panelName: 'panel:customer-sidebar-fields',
    fields: [
      { id: 'name', defaultVisible: true, required: true },
      { id: 'description', defaultVisible: true },
      { id: 'domains', defaultVisible: true },
      { id: 'owner', defaultVisible: true },
      { id: 'accountManager', defaultVisible: true },
      { id: 'email', defaultVisible: true },
      { id: 'phone', defaultVisible: true },
      { id: 'mobile', defaultVisible: true },
      { id: 'team', defaultVisible: false },
      { id: 'linkedinUrl', defaultVisible: false },
      { id: 'twitterHandle', defaultVisible: false },
      { id: 'employeeCount', defaultVisible: false },
      { id: 'preferredLanguage', defaultVisible: false },
      { id: 'vatNumber', defaultVisible: false },
      { id: 'registrationNumber', defaultVisible: false },
      { id: 'paymentTerms', defaultVisible: false },
      { id: 'currency', defaultVisible: false },
      { id: 'source', defaultVisible: false },
      { id: 'categories', defaultVisible: true },
      { id: 'industry', defaultVisible: true },
      { id: 'type', defaultVisible: false },
      { id: 'status', defaultVisible: false },
      { id: 'lifecycleStage', defaultVisible: false },
      { id: 'segment', defaultVisible: false },
      { id: 'rating', defaultVisible: false },
      { id: 'lastContactDate', defaultVisible: false },
      { id: 'relationshipSince', defaultVisible: false },
      { id: 'nextFollowUpDate', defaultVisible: false },
      { id: 'lifetimeValue', defaultVisible: false },
      { id: 'leadScore', defaultVisible: false },
      { id: 'npsScore', defaultVisible: false },
      { id: 'address', defaultVisible: true },
      { id: 'contacts', defaultVisible: true },
      { id: 'lists', defaultVisible: false },
    ],
  },
  'ticket-sidebar': {
    panelName: 'panel:ticket-sidebar',
    fields: [
      { id: 'status', defaultVisible: true, required: true },
      { id: 'priority', defaultVisible: true },
      { id: 'assignee', defaultVisible: true },
      { id: 'type', defaultVisible: true },
      { id: 'channel', defaultVisible: true },
      { id: 'created', defaultVisible: true },
      { id: 'customer', defaultVisible: true },
      { id: 'tags', defaultVisible: true },
      { id: 'linkedReports', defaultVisible: false },
      { id: 'linkedConversations', defaultVisible: false },
    ],
  },
};
