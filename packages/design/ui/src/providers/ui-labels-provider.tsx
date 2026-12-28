"use client"

import type { DateStyle } from "../lib/date-text"
import * as React from "react"
import type { Locale } from "date-fns"
import {
  ANALYTICS_RANGE_PICKER_LABELS,
  AUDIO_CLIP_INPUT_LABELS,
  AS_OF_STAMP_LABELS,
  AUTOCOMPLETE_LABELS,
  BREADCRUMB_LABELS,
  COLOR_PICKER_LABELS,
  COMMAND_LABELS,
  COMMENT_INPUT_LABELS,
  DATE_PICKER_LABELS,
  DIALOG_LABELS,
  DRAWER_FIELD_SETTINGS_LABELS,
  DROPZONE_LABELS,
  ENTITY_DETAIL_PANEL_LABELS,
  ENTITY_DETAIL_VIEW_LABELS,
  FILTER_PILLS_LABELS,
  GANTT_LABELS,
  INFO_TOOLTIP_LABELS,
  KPI_DELTA_LABELS,
  LIST_TABLE_LABELS,
  LIST_TOOLBAR_LABELS,
  MESSAGE_INPUT_LABELS,
  MULTI_SELECT_LABELS,
  NUMBER_INPUT_LABELS,
  PAGE_TABS_LABELS,
  SAVE_BAR_LABELS,
  SIDEBAR_LABELS,
  SIDEBAR_USER_MENU_LABELS,
  TIME_PICKER_LABELS,
  WELDAGENT_INPUT_LABELS,
  WORKFLOW_CANVAS_LABELS,
} from "./ui-labels-defaults"

/**
 * Text the shared components render themselves (close buttons, presence
 * status, loaders, confirm/cancel, dismiss, retry), and the locale they format
 * dates and numbers in. The ui package has no i18n of its own, so an app
 * passes its translations once at the root; without a provider the English
 * defaults apply. A component that also takes the same text as a prop
 * (`ConfirmDialog`'s `confirmLabel`, `PageLoader`'s `label`) prefers the prop.
 *
 * The groups below the flat labels hold one component each; their English is
 * in `ui-labels-defaults.ts`, and the platform fills each from
 * `t.uiLibrary.<group>`.
 */
export interface UiLabels {
  /** BCP 47 tag for dates and numbers the components format (`Intl`). */
  locale: string
  /** date-fns locale for month and weekday names and relative times; US English when left out. */
  dateFnsLocale?: Locale
  /** How date fields (`DateInput`) write a date: the user's own format and region. The language's way (`locale`) when left out. */
  dateStyle?: DateStyle
  close: string
  search: string
  send: string
  back: string
  dismiss: string
  retry: string
  /** Loader text (`PageLoader`). */
  loading: string
  /** Default message of a failed load (`ErrorState`). */
  loadError: string
  confirm: string
  cancel: string
  save: string
  /** An icon-only × that takes something away (`FilterPillRemove`). */
  remove: string
  presence: {
    online: string
    busy: string
    dnd: string
    away: string
    offline: string
  }
  auditTimeline: {
    noActivity: string
    details: string
    /** A change from or to nothing. */
    none: string
    /** The `todo` status value. */
    todo: string
  }
  analyticsRangePicker: typeof ANALYTICS_RANGE_PICKER_LABELS
  asOfStamp: typeof AS_OF_STAMP_LABELS
  audioClipInput: typeof AUDIO_CLIP_INPUT_LABELS
  autocomplete: typeof AUTOCOMPLETE_LABELS
  breadcrumb: typeof BREADCRUMB_LABELS
  colorPicker: typeof COLOR_PICKER_LABELS
  command: typeof COMMAND_LABELS
  commentInput: typeof COMMENT_INPUT_LABELS
  datePicker: typeof DATE_PICKER_LABELS
  dialog: typeof DIALOG_LABELS
  drawerFieldSettings: typeof DRAWER_FIELD_SETTINGS_LABELS
  dropzone: typeof DROPZONE_LABELS
  entityDetailPanel: typeof ENTITY_DETAIL_PANEL_LABELS
  entityDetailView: typeof ENTITY_DETAIL_VIEW_LABELS
  filterPills: typeof FILTER_PILLS_LABELS
  gantt: typeof GANTT_LABELS
  infoTooltip: typeof INFO_TOOLTIP_LABELS
  kpiDelta: typeof KPI_DELTA_LABELS
  listTable: typeof LIST_TABLE_LABELS
  listToolbar: typeof LIST_TOOLBAR_LABELS
  messageInput: typeof MESSAGE_INPUT_LABELS
  multiSelect: typeof MULTI_SELECT_LABELS
  numberInput: typeof NUMBER_INPUT_LABELS
  pageTabs: typeof PAGE_TABS_LABELS
  saveBar: typeof SAVE_BAR_LABELS
  sidebar: typeof SIDEBAR_LABELS
  sidebarUserMenu: typeof SIDEBAR_USER_MENU_LABELS
  timePicker: typeof TIME_PICKER_LABELS
  weldagentInput: typeof WELDAGENT_INPUT_LABELS
  workflowCanvas: typeof WORKFLOW_CANVAS_LABELS
}

export const DEFAULT_UI_LABELS: UiLabels = {
  locale: "en-US",
  close: "Close",
  search: "Search",
  send: "Send",
  back: "Back",
  dismiss: "Dismiss",
  retry: "Try again",
  loading: "Loading...",
  loadError: "Something went wrong while loading.",
  confirm: "Confirm",
  cancel: "Cancel",
  save: "Save",
  remove: "Remove",
  presence: {
    online: "Available",
    busy: "Busy",
    dnd: "Do Not Disturb",
    away: "Away",
    offline: "Offline",
  },
  auditTimeline: {
    noActivity: "No activity yet",
    details: "Details",
    none: "none",
    todo: "To Do",
  },
  analyticsRangePicker: ANALYTICS_RANGE_PICKER_LABELS,
  asOfStamp: AS_OF_STAMP_LABELS,
  audioClipInput: AUDIO_CLIP_INPUT_LABELS,
  autocomplete: AUTOCOMPLETE_LABELS,
  breadcrumb: BREADCRUMB_LABELS,
  colorPicker: COLOR_PICKER_LABELS,
  command: COMMAND_LABELS,
  commentInput: COMMENT_INPUT_LABELS,
  datePicker: DATE_PICKER_LABELS,
  dialog: DIALOG_LABELS,
  drawerFieldSettings: DRAWER_FIELD_SETTINGS_LABELS,
  dropzone: DROPZONE_LABELS,
  entityDetailPanel: ENTITY_DETAIL_PANEL_LABELS,
  entityDetailView: ENTITY_DETAIL_VIEW_LABELS,
  filterPills: FILTER_PILLS_LABELS,
  gantt: GANTT_LABELS,
  infoTooltip: INFO_TOOLTIP_LABELS,
  kpiDelta: KPI_DELTA_LABELS,
  listTable: LIST_TABLE_LABELS,
  listToolbar: LIST_TOOLBAR_LABELS,
  messageInput: MESSAGE_INPUT_LABELS,
  multiSelect: MULTI_SELECT_LABELS,
  numberInput: NUMBER_INPUT_LABELS,
  pageTabs: PAGE_TABS_LABELS,
  saveBar: SAVE_BAR_LABELS,
  sidebar: SIDEBAR_LABELS,
  sidebarUserMenu: SIDEBAR_USER_MENU_LABELS,
  timePicker: TIME_PICKER_LABELS,
  weldagentInput: WELDAGENT_INPUT_LABELS,
  workflowCanvas: WORKFLOW_CANVAS_LABELS,
}

/** The component groups of `UiLabels` (everything but the flat labels and the locale). */
export const UI_LABEL_GROUPS = [
  "analyticsRangePicker",
  "asOfStamp",
  "audioClipInput",
  "autocomplete",
  "breadcrumb",
  "colorPicker",
  "command",
  "commentInput",
  "datePicker",
  "dialog",
  "drawerFieldSettings",
  "dropzone",
  "entityDetailPanel",
  "entityDetailView",
  "filterPills",
  "gantt",
  "infoTooltip",
  "kpiDelta",
  "listTable",
  "listToolbar",
  "messageInput",
  "multiSelect",
  "numberInput",
  "pageTabs",
  "saveBar",
  "sidebar",
  "sidebarUserMenu",
  "timePicker",
  "weldagentInput",
  "workflowCanvas",
] as const satisfies ReadonlyArray<keyof UiLabels>

export type UiLabelGroup = (typeof UI_LABEL_GROUPS)[number]

const UiLabelsContext = React.createContext<UiLabels>(DEFAULT_UI_LABELS)

export function UiLabelsProvider({
  labels,
  children,
}: Readonly<{ labels: UiLabels; children: React.ReactNode }>) {
  return <UiLabelsContext.Provider value={labels}>{children}</UiLabelsContext.Provider>
}

export function useUiLabels(): UiLabels {
  return React.useContext(UiLabelsContext)
}
