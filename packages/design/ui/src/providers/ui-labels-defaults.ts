// i18n-ignore-file: the English defaults UiLabelsProvider falls back to; the platform fills every label from @weldsuite/i18n
/**
 * English text of the shared components, one group per component. These are
 * the defaults of `UiLabels` (see `ui-labels-provider.tsx`); an app hands its
 * translations over in the same shape. The platform fills every group from
 * `t.uiLibrary.<group>` (`@weldsuite/i18n`, namespace `uiLibrary`), so a key
 * added here goes into `en` and `nl` `ui-library.ts` with the same English.
 *
 * Plain data and no imports: components import the provider, and the provider
 * imports this file.
 */

/** `AudioClipInput`: record, upload, play and remove one short clip. */
export const AUDIO_CLIP_INPUT_LABELS = {
  record: "Record",
  stopRecording: "Stop recording",
  upload: "Upload file",
  play: "Play",
  stopPlaying: "Stop playing",
  remove: "Remove",
  /** Spoken to assistive technology when recording starts. */
  recording: "Recording",
  processing: "Preparing the audio...",
  saving: "Saving...",
  empty: "No recording yet",
  /** `{seconds}`: the clip's length. */
  length: "Length: {seconds} s",
  /** `{seconds}`: the longest clip. */
  maxLength: "Up to {seconds} s",
  errors: {
    microphoneDenied: "Microphone access is denied. Allow the microphone in your browser settings and try again.",
    microphoneUnavailable: "No microphone is available, or another app is using it.",
    unsupported: "This browser cannot record or convert audio. Upload a file instead.",
    decodeFailed: "This file is not audio this browser can read.",
    empty: "The clip is empty.",
    /** `{seconds}`: the longest clip. */
    tooLong: "The clip is longer than {seconds} s.",
    playFailed: "The clip could not be played.",
  },
}

export const AUTOCOMPLETE_LABELS = {
  placeholder: "Select an option...",
  searchPlaceholder: "Search...",
  noResults: "No results found.",
  searching: "Searching...",
  /** `{count}` is the shortest search the host looks up. */
  typeAtLeast: "Type at least {count} characters to search",
}

export const BREADCRUMB_LABELS = {
  /** Screen-reader name of the collapsed-items ellipsis. */
  more: "More",
}

export const COLOR_PICKER_LABELS = {
  mode: "Mode",
}

export const COMMAND_LABELS = {
  title: "Command Palette",
  description: "Search for a command to run...",
}

export const COMMENT_INPUT_LABELS = {
  placeholder: "Add a comment...",
}

export const DATE_PICKER_LABELS = {
  placeholder: "Pick a date",
}

export const DIALOG_LABELS = {
  discardTitle: "Discard what you typed?",
  discardDescription: "It is not saved yet. If you close this window now, it is lost.",
  discard: "Discard",
  keepEditing: "Keep editing",
}

export const DRAWER_FIELD_SETTINGS_LABELS = {
  visibleFields: "Visible fields",
  configureVisibleFields: "Configure visible fields",
  resetToDefaults: "Reset to defaults",
}

export const DROPZONE_LABELS = {
  uploadFile: "Upload a file",
  dragAndDrop: "Drag and drop or click to upload",
  /** `{types}`: the accepted types as a list. */
  accepts: "Accepts {types}",
  /** `{size}`: the largest file size in megabytes. */
  maxSize: "up to {size} MB",
  maxFiles: { one: "max {count} file", other: "max {count} files" },
}

export const ENTITY_DETAIL_PANEL_LABELS = {
  titlePlaceholder: "Task name",
  moreActions: "More actions",
  share: "Share",
  copyLink: "Copy link",
  duplicate: "Duplicate",
  addToFavorites: "Add to favorites",
  archive: "Archive",
  delete: "Delete",
  visibility: "This item is visible to everyone.",
  description: "Description",
  descriptionPlaceholder: "Add a description...",
  subItems: "Subtasks",
  add: "Add",
  /** `{items}`: the sub-items' label, lower-cased. */
  noSubItems: "No {items} yet",
  comments: "Comments",
  allActivity: "All activity",
  commentPlaceholder: "Add a comment...",
}

export const ENTITY_DETAIL_VIEW_LABELS = {
  minimize: "Minimize",
  expand: "Expand",
  previous: "Previous",
  next: "Next",
  hideSidebar: "Hide sidebar",
  showSidebar: "Show sidebar",
  resize: "Drag to resize",
  resizeOrCollapse: "Drag to resize, double-click to collapse",
}

export const FILTER_PILLS_LABELS = {
  filter: "Filter",
  addFilter: "Add filter",
  removeFilter: "Remove filter",
  selectCondition: "Select condition",
  operators: {
    contains: "contains",
    notContains: "not contains",
    is: "is",
    isNot: "is not",
    equals: "equals",
    greaterThan: "greater than",
    lessThan: "less than",
    before: "before",
    after: "after",
  },
  /** `{field}`: the filter's label, lower-cased. */
  typeValue: "Type {field}",
  /** `{field}`: the filter's label, lower-cased. */
  selectValue: "Select {field}",
  /** Stands in for `{field}` when the filter has no label. */
  value: "value",
  enterValue: "Enter value",
  apply: "Apply",
  yes: "Yes",
  no: "No",
  noOptions: "No options available",
  search: "Search...",
  noResults: "No results",
}

export const GANTT_LABELS = {
  today: "Today",
  week: "Week",
  /** `{quarter}`: 1 to 4. */
  quarter: "Q{quarter} {year}",
  /** `{duration}`: how long an open-ended item has run so far. */
  soFar: "{duration} so far",
  noDates: "No dates",
  items: "Issues",
  duration: "Duration",
  rename: "Rename",
  removeMarker: "Remove marker",
}

export const INFO_TOOLTIP_LABELS = {
  moreInformation: "More information",
}

/** The − and + buttons of a `NumberInput` with `stepper`. */
export const NUMBER_INPUT_LABELS = {
  decrease: "Decrease",
  increase: "Increase",
}

export const LIST_TABLE_LABELS = {
  noResults: "No results",
  clearFilters: "Clear filters",
  /** Group of the rows no group claims. */
  other: "Other",
  openRowActions: "Open row actions",
}

export const LIST_TOOLBAR_LABELS = {
  searchPlaceholder: "Search...",
}

export const MESSAGE_INPUT_LABELS = {
  placeholder: "Write your message...",
  attachFile: "Attach file",
  moreActions: "More actions",
  send: "Send",
}

export const MULTI_SELECT_LABELS = {
  placeholder: "Select…",
  searchPlaceholder: "Search…",
  noResults: "No results.",
  /** `{label}`: the chosen option. */
  remove: "Remove {label}",
}

export const SAVE_BAR_LABELS = {
  unsaved: "You have unsaved changes.",
}

export const PAGE_TABS_LABELS = {
  moreTabs: "More tabs",
  moreCount: "+{count} more",
}

export const SIDEBAR_LABELS = {
  title: "Sidebar",
  description: "Displays the mobile sidebar.",
  toggle: "Toggle Sidebar",
}

export const SIDEBAR_USER_MENU_LABELS = {
  user: "User",
  emailAccount: "Email Account",
  selectAccount: "Select Account",
  addAccount: "Add Account",
  setAsDefault: "Set as default",
  defaultAccount: "Default",
  workspace: "Workspace",
  createWorkspace: "Create Workspace",
  settings: "Settings",
  signOut: "Sign out",
}

export const TIME_PICKER_LABELS = {
  placeholder: "Select time",
  hour: "Hour",
  minute: "Min",
  clear: "Clear",
}

export const WELDAGENT_INPUT_LABELS = {
  placeholder: "Ask WeldAgent anything...",
  mention: "Mention",
  addImage: "Add image",
  attachFile: "Attach file",
  settings: "Settings",
  addAttachment: "Add attachment",
  removeAttachment: "Remove attachment",
  voiceInput: "Voice input",
  sendMessage: "Send message",
}

/** Text of the workflow canvas, its nodes and the step-config parts. */
export const WORKFLOW_CANVAS_LABELS = {
  canvas: {
    zoomIn: "Zoom in",
    zoomOut: "Zoom out",
    resetLayout: "Reset layout",
    selectTrigger: "Select Trigger",
    triggerLabels: {
      trigger: "Trigger",
      schedule: "Scheduled Trigger",
      entity_event: "Entity Event",
      integration_event: "Integration Event",
      webhook: "Webhook Trigger",
      manual: "Manual Trigger",
      api: "API Trigger",
      workflow_complete: "On Workflow Complete",
      feed: "RSS or Atom feed",
    },
    actionLabels: {
      send_email: "Send Email",
      read_email: "Read Email",
      reply_email: "Reply to Email",
      read_web_pages: "Read Web Pages",
      http_request: "HTTP Request",
      delay: "Delay",
      condition: "Condition",
      loop: "Loop",
      set_variable: "Set Variable",
      transform_data: "Transform Data",
      create_record: "Create Record",
      create_customer: "Create Company",
      create_contact: "Create Contact",
      update_contact: "Update Contact",
      create_lead: "Create Lead",
      create_deal: "Create Deal",
      move_deal_stage: "Move Deal Stage",
      log_activity: "Log Activity",
      create_task: "Create Task",
      create_conversation: "Open Inbox Conversation",
      parse_alert: "Read Alert",
      update_record: "Update Record",
      delete_record: "Delete Record",
      query_data: "Query Data",
      send_notification: "Send Notification",
      post_chat_message: "Post Chat Message",
      run_script: "Run Script",
      ai_generate: "AI Generate",
      ai_extract: "AI Extract",
      ai_summarize: "AI Summarize",
      send_message: "Send Bot Message",
      send_choices: "Send Choices",
      collect_input: "Collect Input",
      ai_agent: "AI Agent",
      manual_step: "Manual Step",
    },
    subAgentNodeAgentLabel: "Agent",
    setupRequired: "Setup required",
    addStep: "Add step",
    branchLabels: {
      ifTrue: "If true",
      ifFalse: "If false",
      conditionMet: "Condition met",
      conditionNotMet: "Condition not met",
      forEachItem: "For each item",
    },
    lockedTriggerSummary: "Person added to sequence",
  },
  actionNode: {
    /** The type line on a step card, per action type. */
    categories: {
      send_email: "Email",
      read_email: "Email",
      reply_email: "Email",
      read_web_pages: "Integrations",
      http_request: "Integrations",
      delay: "Flow control",
      condition: "Conditions",
      loop: "Flow control",
      set_variable: "Variables",
      transform_data: "Data",
      create_record: "Records",
      create_customer: "CRM",
      update_record: "Records",
      delete_record: "Records",
      query_data: "Records",
      send_notification: "Notifications",
      run_script: "Scripts",
      ai_generate: "AI",
      ai_classify: "AI",
      ai_extract: "AI",
      ai_summarize: "AI",
      assign_conversation: "Conversations",
      tag_conversation: "Conversations",
      change_conversation_status: "Conversations",
      change_priority: "Conversations",
      send_reply: "Conversations",
      add_internal_note: "Conversations",
      create_ticket_from_conversation: "Tickets",
      apply_sla: "SLA",
      trigger_csat: "Satisfaction",
      send_message: "Messages",
      send_choices: "Messages",
      collect_input: "Messages",
      ai_agent: "Agents",
      manual_step: "Approvals",
    },
    defaultCategory: "Action",
    notConfigured: "Not configured",
    subAgent: "Sub-Agent",
    /** `{to}`: the recipient. */
    to: "To: {to}",
    /** `{duration}`: one of `delayUnits`. */
    wait: "Wait {duration}",
    delayUnits: {
      days: { one: "{count} day", other: "{count} days" },
      hours: { one: "{count} hour", other: "{count} hours" },
      minutes: { one: "{count} minute", other: "{count} minutes" },
      seconds: { one: "{count} second", other: "{count} seconds" },
    },
  },
  conditionNode: {
    condition: "Condition",
    loop: "Loop",
    clickToConfigure: "Click to configure",
    checkAgentStatus: "Check agent status",
  },
  triggerNode: {
    badge: "Trigger",
    clickToConfigure: "Click to configure",
    integrationEvent: "Connected app event",
    recurringSchedule: "Recurring schedule",
    scheduled: "Scheduled",
    /** `{triggerOn}`: the outcome the previous workflow ends with, or `completion`. */
    onCompletion: "On {triggerOn}",
    completion: "completion",
    httpEndpoint: "HTTP endpoint",
    manuallyTriggered: "Manually triggered",
    apiTriggered: "Triggered via API",
    feed: "New feed items",
  },
  subAgentNode: {
    remove: "Remove sub-agent",
  },
  emailStepCard: {
    to: "To",
    subject: "Subject",
  },
  variablePicker: {
    searchPlaceholder: "Search variables...",
    noVariablesFound: "No variables found",
    clickToInsertHint: "Click to insert as",
    insertButton: "Insert",
    variablesButton: "Variables",
    groups: {
      workflowVariables: "Workflow Variables",
      environment: "Environment",
      triggerData: "Trigger Data",
    },
    /** Group of one step's outputs. `{index}` counts from 1. */
    stepGroup: "Step {index}: {name}",
    /** What each trigger delivers, by field. */
    triggerFields: {
      entityType: "Entity Type",
      eventType: "Event Type",
      recordId: "Record ID",
      recordData: "Record Data",
      recordEmail: "Record Email",
      previousData: "Previous Data",
      changedFields: "Changed Fields",
      userId: "User ID",
      timestamp: "Timestamp",
      scheduledTime: "Scheduled Time",
      scheduledTimeLocal: "Scheduled Time (schedule timezone)",
      runId: "Run ID",
      requestBody: "Request Body",
      requestHeaders: "Request Headers",
      queryParameters: "Query Parameters",
      httpMethod: "HTTP Method",
      provider: "Provider",
      event: "Event",
      eventPayload: "Event Payload",
      sourceWorkflowName: "Previous workflow",
      sourceWorkflowId: "Previous workflow ID",
      sourceExecutionId: "Previous run ID",
      completionStatus: "Completion Status",
      feedItemTitle: "Item title",
      feedItemLink: "Item link",
      feedItemText: "Item text",
      feedItemChange: "New or updated",
      feedItemPublished: "Published",
      feedItemUpdated: "Last changed",
      feedItemAuthor: "Author",
      feedItemId: "Item ID",
      feedTitle: "Feed name",
      feedUrl: "Feed address",
      apiRequestData: "Request Data",
      api: "Triggered By",
      triggerData: "Trigger Data",
    },
    /** What each step type outputs, by field. */
    stepOutputs: {
      success: "Success",
      messageId: "Message ID",
      senderEmail: "Sender Email",
      statusCode: "Status Code",
      responseBody: "Response Body",
      responseHeaders: "Response Headers",
      created: "Created",
      createdRecord: "Created Record",
      recordId: "Record ID",
      contactId: "Contact ID",
      contactName: "Contact Name",
      contactEmail: "Contact Email",
      leadId: "Lead ID",
      leadName: "Lead Name",
      leadEmail: "Lead Email",
      dealId: "Deal ID",
      dealName: "Deal Name",
      stage: "Stage",
      stageId: "Stage ID",
      status: "Status",
      activityId: "Activity ID",
      activityType: "Activity Type",
      subject: "Subject",
      channelId: "Channel ID",
      taskId: "Task ID",
      taskNumber: "Task Number",
      taskKey: "Task Key",
      projectId: "Project ID",
      taskTitle: "Task Title",
      taskUrl: "Task URL",
      issueId: "Issue ID",
      issueKey: "Issue Key",
      commentId: "Comment ID",
      findingId: "Finding ID",
      conversationId: "Conversation ID",
      conversationNumber: "Conversation Number",
      state: "State",
      priority: "Priority",
      assigneeId: "Assignee ID",
      source: "Source",
      externalId: "External ID",
      title: "Title",
      message: "Message",
      severity: "Severity",
      resolved: "Resolved",
      link: "Link",
      tags: "Tags",
      emailText: "Email Text",
      emailConversation: "Conversation Text",
      senderName: "Sender Name",
      replyAddress: "Reply Address",
      mailbox: "Mailbox",
      emailCount: "Emails in Conversation",
      emailsSent: "Emails Sent by Us",
      hasAttachments: "Has Attachments",
      isAutomatic: "Automatic Email",
      pageText: "Page Text",
      webPages: "Pages",
      customerId: "Customer ID",
      customerName: "Customer Name",
      customerEmail: "Customer Email",
      updated: "Updated",
      updatedRecord: "Updated Record",
      deleted: "Deleted",
      records: "Records",
      count: "Count",
      passed: "Passed",
      checkedValue: "Checked Value",
      transformedData: "Transformed Data",
      variableName: "Variable Name",
      variableValue: "Variable Value",
      itemCount: "Item Count",
      delayed: "Delayed",
      duration: "Duration",
      approved: "Approved",
      decision: "Decision",
      comment: "Comment",
      decidedById: "Decided By (user ID)",
      decidedBy: "Decided By",
      decidedAt: "Decided At",
      sent: "Sent",
      notificationIds: "Notification IDs",
      notificationCount: "Notification Count",
      skippedRecipients: "Skipped Recipients",
      strategy: "Strategy",
      updatedTags: "Updated Tags",
      newStatus: "New Status",
      result: "Result",
    },
  },
  fieldBuilder: {
    addField: "Add Field",
    fieldPlaceholder: "Field",
    fieldNamePlaceholder: "field_name",
    customField: "Custom field",
    valuePlaceholder: "Value...",
    removeField: "Remove field",
    /** The suggested fields of a record type, by field. */
    fields: {
      name: "Name",
      firstName: "First Name",
      lastName: "Last Name",
      email: "Email",
      phone: "Phone",
      company: "Company",
      leadSource: "Lead Source",
      status: "Status",
      notes: "Notes",
      address: "Address",
      city: "City",
      country: "Country",
      jobTitle: "Job Title",
      department: "Department",
      value: "Value",
      probability: "Probability (%)",
      expectedCloseDate: "Expected Close Date",
      stage: "Stage",
      subject: "Subject",
      description: "Description",
      priority: "Priority",
      assignee: "Assignee",
      customer: "Customer",
      total: "Total",
      currency: "Currency",
      sku: "SKU",
      price: "Price",
      stock: "Stock",
      category: "Category",
      startDate: "Start Date",
      endDate: "End Date",
      budget: "Budget",
      title: "Title",
      dueDate: "Due Date",
      project: "Project",
    },
  },
  filterBuilder: {
    addFilter: "Add Filter",
    noFilters: "No filters yet",
    fieldPlaceholder: "Field",
    valuePlaceholder: "Value...",
    /** Joins one filter to the one above it. */
    and: "AND",
    removeFilter: "Remove filter",
    operators: {
      eq: "Equals",
      neq: "Not equals",
      gt: "Greater than",
      gte: "Greater or equal",
      lt: "Less than",
      lte: "Less or equal",
      contains: "Contains",
      startsWith: "Starts with",
      endsWith: "Ends with",
      in: "In list",
      isNull: "Is empty",
      isNotNull: "Is not empty",
    },
  },
  entityTypeSelect: {
    placeholder: "Select entity type...",
    groups: {
      crm: "CRM",
      helpdesk: "Helpdesk",
      inventory: "Inventory",
      projects: "Projects",
      mail: "Mail",
      workflow: "Workflow",
      host: "Hosting",
    },
    entities: {
      lead: { label: "Lead", description: "Sales leads" },
      customer: { label: "Customer", description: "Customer accounts" },
      contact: { label: "Contact", description: "Contact persons" },
      opportunity: { label: "Opportunity", description: "Sales opportunities" },
      activity: { label: "Activity", description: "CRM activities" },
      pipeline_stage: { label: "Pipeline Stage", description: "Sales pipeline stages" },
      ticket: { label: "Ticket", description: "Support tickets" },
      ticket_message: { label: "Ticket Message", description: "Ticket replies" },
      department: { label: "Department", description: "Support departments" },
      canned_response: { label: "Canned Response", description: "Response templates" },
      product: { label: "Product", description: "Product catalog" },
      project: { label: "Project", description: "Projects" },
      task: { label: "Task", description: "Project tasks" },
      milestone: { label: "Milestone", description: "Project milestones" },
      time_entry: { label: "Time Entry", description: "Time tracking entries" },
      project_file: { label: "Project File", description: "Project files" },
      project_member: { label: "Project Member", description: "Project team members" },
      mail_account: { label: "Mail Account", description: "Email accounts" },
      mail_message: { label: "Mail Message", description: "Email messages" },
      mail_folder: { label: "Mail Folder", description: "Email folders" },
      mail_template: { label: "Mail Template", description: "Email templates" },
      workflow: { label: "Workflow", description: "Automation workflows" },
      workflow_execution: { label: "Workflow Execution", description: "Workflow runs" },
      workflow_variable: { label: "Workflow Variable", description: "Workflow variables" },
      host_domain: { label: "Domain", description: "Registered domains" },
    },
  },
}

export const ANALYTICS_RANGE_PICKER_LABELS = {
  /** Accessible name of the button that opens the range picker. */
  rangeLabel: "Date range",
  /** The entry that opens the day calendar. */
  custom: "Custom range",
  /** Under the calendar, until a first and last day are picked. */
  pickDays: "Pick the first and the last day",
  apply: "Apply",
  /** Back from the calendar to the preset list. */
  back: "Back to ranges",
  /** The switch that adds the previous period to the numbers. */
  compare: "Compare with previous period",
}

/** `{percent}` is the size of the change, as formatted by the locale ("12.5%"). */
export const KPI_DELTA_LABELS = {
  up: "up {percent} compared with the previous period",
  down: "down {percent} compared with the previous period",
  flat: "unchanged compared with the previous period",
  /** A change with no percentage (the previous value was 0). */
  upNoPercent: "up compared with the previous period",
  downNoPercent: "down compared with the previous period",
}

/** `{when}` is the time ("14:32"), or the date and time when it was not today. */
export const AS_OF_STAMP_LABELS = {
  asOf: "As of {when}",
  refresh: "Refresh",
  refreshing: "Refreshing...",
}
