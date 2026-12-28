import { useEffect, useMemo, type ReactNode } from 'react';
import { UiLabelsProvider, type UiLabels } from '@weldsuite/ui/providers/ui-labels-provider';
import { useI18n } from '@/lib/i18n/provider';
import { useDateLocale } from '@/lib/i18n/date-locale';
import { isExplicitDatePattern } from '@/lib/weldbooks/format';
import { useWorkspaceFormat } from '@/lib/weldbooks/workspace-format';

/**
 * Keeps `<html lang>` on the active locale (index.html ships `lang="en"`), so
 * screen readers pronounce Dutch as Dutch, and hands the shared ui
 * components their translated labels and the locale they format dates and
 * numbers in. Each component group comes whole from `t.uiLibrary`, which has
 * the shape of the library's English defaults.
 */
export function AccessibilityBridge({ children }: Readonly<{ children: ReactNode }>) {
  const { language, t } = useI18n();
  const { intlLocale, dateFnsLocale } = useDateLocale();
  const { dateLocale, dateFormat } = useWorkspaceFormat();

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  const labels = useMemo<UiLabels>(
    () => ({
      locale: intlLocale,
      dateFnsLocale,
      dateStyle: {
        locale: dateLocale ?? intlLocale,
        pattern: isExplicitDatePattern(dateFormat) ? dateFormat : undefined,
      },
      close: t.common.actions.close,
      search: t.common.actions.search,
      send: t.common.a11y.send,
      back: t.common.actions.back,
      dismiss: t.common.actions.dismiss,
      retry: t.common.actions.retry,
      loading: t.common.labels.loading,
      loadError: t.common.labels.loadError,
      confirm: t.common.actions.confirm,
      cancel: t.common.actions.cancel,
      save: t.common.actions.save,
      remove: t.common.actions.remove,
      presence: t.common.a11y.presence,
      auditTimeline: t.common.auditTimeline,
      analyticsRangePicker: t.uiLibrary.analyticsRangePicker,
      asOfStamp: t.uiLibrary.asOfStamp,
      audioClipInput: t.uiLibrary.audioClipInput,
      autocomplete: t.uiLibrary.autocomplete,
      breadcrumb: t.uiLibrary.breadcrumb,
      colorPicker: t.uiLibrary.colorPicker,
      command: t.uiLibrary.command,
      commentInput: t.uiLibrary.commentInput,
      datePicker: t.uiLibrary.datePicker,
      dialog: t.uiLibrary.dialog,
      drawerFieldSettings: t.uiLibrary.drawerFieldSettings,
      dropzone: t.uiLibrary.dropzone,
      entityDetailPanel: t.uiLibrary.entityDetailPanel,
      entityDetailView: t.uiLibrary.entityDetailView,
      filterPills: t.uiLibrary.filterPills,
      gantt: t.uiLibrary.gantt,
      infoTooltip: t.uiLibrary.infoTooltip,
      kpiDelta: t.uiLibrary.kpiDelta,
      listTable: t.uiLibrary.listTable,
      listToolbar: t.uiLibrary.listToolbar,
      messageInput: t.uiLibrary.messageInput,
      multiSelect: t.uiLibrary.multiSelect,
      numberInput: t.uiLibrary.numberInput,
      pageTabs: t.uiLibrary.pageTabs,
      saveBar: t.uiLibrary.saveBar,
      sidebar: t.uiLibrary.sidebar,
      sidebarUserMenu: t.uiLibrary.sidebarUserMenu,
      timePicker: t.uiLibrary.timePicker,
      weldagentInput: t.uiLibrary.weldagentInput,
      workflowCanvas: t.uiLibrary.workflowCanvas,
    }),
    [t, intlLocale, dateFnsLocale, dateLocale, dateFormat],
  );

  return <UiLabelsProvider labels={labels}>{children}</UiLabelsProvider>;
}
