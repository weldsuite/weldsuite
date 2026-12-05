import { DEFAULT_UI_LABELS, UiLabelsProvider, type UiLabels } from '@weldsuite/ui/providers/ui-labels-provider';
import {
  DEFAULT_MEET_LABELS,
  MeetLabelsProvider,
  type MeetLabels,
} from '@weldsuite/weldmeet-ui/providers/meet-labels';
import { t, textLanguage } from '../lib/i18n';
import { App } from '../popup/App';
import { mount } from './mount';

const language = textLanguage();

// The shared @weldsuite/ui components in the popup (the login details page's
// EntityDetailView, PageTabs and PageLoader, the filter pills' remove button)
// take their words from here, in the browser's language. Groups the popup
// doesn't render keep the library's English defaults.
const labels: UiLabels = {
  ...DEFAULT_UI_LABELS,
  locale: language,
  close: t('close'),
  search: t('searchLabel'),
  // The login details page's back button: it always returns to the logins.
  back: t('backToLogins'),
  remove: t('filterRemove'),
  retry: t('retry'),
  loading: t('loading'),
  cancel: t('cancel'),
  pageTabs: { moreTabs: t('moreTabs'), moreCount: t('moreTabsCount') },
};

// The toolbar's FilterPills come from @weldsuite/weldmeet-ui and read the
// `filterPills` group of its own labels provider; the popup renders nothing
// else from that package, so the other groups keep their defaults.
const meetLabels: MeetLabels = {
  ...DEFAULT_MEET_LABELS,
  filterPills: {
    filter: t('filterButton'),
    selectCondition: t('filterSelectCondition'),
    operators: {
      contains: t('filterContains'),
      notContains: t('filterNotContains'),
      is: t('filterIs'),
      isNot: t('filterIsNot'),
      equals: t('filterEquals'),
      greaterThan: t('filterGreaterThan'),
      lessThan: t('filterLessThan'),
      before: t('filterBefore'),
      after: t('filterAfter'),
    },
    yes: t('filterYes'),
    no: t('filterNo'),
    typeField: t('filterTypeField'),
    selectField: t('filterSelectField'),
    selectValue: t('filterSelectValue'),
    enterValue: t('filterEnterValue'),
    apply: t('filterApply'),
    noOptions: t('filterNoOptions'),
    search: t('filterSearch'),
    noResults: t('filterNoResults'),
  },
};

mount(
  <UiLabelsProvider labels={labels}>
    <MeetLabelsProvider labels={meetLabels} locale={language}>
      <App />
    </MeetLabelsProvider>
  </UiLabelsProvider>,
);
