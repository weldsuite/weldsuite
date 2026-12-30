import { common } from './common';
import { navigation } from './navigation';
import { dashboard } from './dashboard';
import { accounts } from './accounts';
import { journal } from './journal';
import { invoices } from './invoices';
import { banking } from './banking';
import { customers } from './customers';
// Identity layer (Companies/People refactor)
import { companies } from './companies';
import { people } from './people';
import { lists } from './lists';
import { vendors } from './vendors';
import { reports } from './reports';
import { settings } from './settings';
import { inbox } from './inbox';
import { validation } from './validation';
import { errors } from './errors';
import { bills } from './bills';
import { assets } from './assets';
import { accounting } from './accounting';
import { weldstash } from './weldstash';
import { commerce } from './commerce';
import { crm } from './crm';
import { crmInbox } from './crm-inbox';
import { crmInboxRules } from './crm-inbox-rules';
import { projects } from './projects';
import { task } from './task';
import { helpdesk } from './helpdesk';
import { host } from './host';
import { mail } from './mail';
import { woocommerce } from './woocommerce';
import { shopify } from './shopify';
import { social } from './social';
import { porting } from './porting';
import { weldchat } from './weldchat';
import { weldcalendar } from './weldcalendar';
import { weldmeet } from './weldmeet';
import { welddrive } from './welddrive';
import { weldconnect } from './weldconnect';
import { weldsuiteHome } from './weldsuiteHome';
import { welddata } from './welddata';
import { weldpass } from './weldpass';
import { weldsheets } from './weldsheets';
import { sheetData } from './sheet-data';
import { liveBlocks } from './live-blocks';
import { weldsign } from './weldsign';
import { weldpanel } from './weldpanel';
import { weldmerge } from './weldmerge';
import { weldforms } from './weldforms';
import { weldformsResults } from './weldforms-results';
import { welddocs } from './welddocs';
import { weldboard } from './weldboard';
import { weldhr } from './weldhr';
import { weldknow } from './weldknow';
import { weldads } from './weldads';
import { assetSources } from './asset-sources';
import { deskInbox2 } from './desk-inbox2';
import { deskCatalog } from './desk-catalog';
import { deskProblems } from './desk-problems';
import { deskSipTrunks } from './desk-sip-trunks';
import { deskCallTranslation } from './desk-call-translation';
import { deskBi } from './desk-bi';
import { blockEditor } from './block-editor';
import { weldapps } from './weldapps';
import { weldobjects } from './weldobjects';
import { sweep } from './sweep';
import { developer } from './developer';
import { weldbooksUs } from './weldbooks-us';
import { weldbooksIn } from './weldbooks-in';
import { weldbooksNl } from './weldbooks-nl';
import { weldbooksVatReport } from './weldbooks-vat-report';
import { weldbooksBr } from './weldbooks-br';
import { weldbooksConnected } from './weldbooks-connected';
import { weldbooksContactPage } from './weldbooks-contact-page';
import { weldbooksAssistant } from './weldbooks-assistant';
import { weldstashAssistant } from './weldstash-assistant';
import { weldknowAssistant } from './weldknow-assistant';
import { weldcommerceAssistant } from './weldcommerce-assistant';
import { weldbooksQuestions } from './weldbooks-questions';
import { weldbooksReceipts } from './weldbooks-receipts';
import { weldbooksSales } from './weldbooks-sales';
import { weldbooksPayments } from './weldbooks-payments';
import { weldbooksPeppol } from './weldbooks-peppol';
import { admin } from './admin';
import { partner } from './partner';
import { reach } from './reach';
import { reachEngage } from './reach-engage';
import { helpdeskWidget } from './helpdeskWidget';
// WeldFlow project control and delivery: one module per slice
import { flowApprovals } from './flow-approvals';
import { flowGovernance } from './flow-governance';
import { flowSchedule } from './flow-schedule';
import { flowReporting } from './flow-reporting';
import { flowFinance } from './flow-finance';
import { flowClosing } from './flow-closing';
import { flowAgile } from './flow-agile';
import { flowAgileBacklog } from './flow-agile-backlog';
import { flowReleases } from './flow-releases';
import { flowAgileSprints } from './flow-agile-sprints';
import { flowPortfolio } from './flow-portfolio';
import { projectPortal } from './project-portal';
import { formsPortal } from './forms-portal';
import { weldphotos } from './weldphotos';
import { weldvpn } from './weldvpn';
import { weldslides } from './weldslides';
import { weldslidesPresent } from './weldslides-present';
import { weldslidesFiles } from './weldslides-files';
import { weldbound } from './weldbound';
import { presentPortal } from './present-portal';
import { weldstashPurchasing } from './weldstash-purchasing';
import { weldstashReplenishment } from './weldstash-replenishment';
import { uiLibrary } from './ui-library';
import { analytics } from './analytics';
import { weldinsights } from './weldinsights';
import { platformShell } from './platform-shell';
import { browserPanel } from './browser-panel';
import { weldcall } from './weldcall';
import { weldagent } from './weldagent';
import { onboarding } from './onboarding';

export const en = {
  common,
  navigation,
  dashboard,
  accounts,
  journal,
  invoices,
  banking,
  customers,
  companies,
  people,
  lists,
  vendors,
  reports,
  settings,
  inbox,
  validation,
  errors,
  bills,
  assets,
  accounting,
  weldstash,
  commerce,
  crm,
  crmInbox,
  crmInboxRules,
  projects,
  task,
  helpdesk,
  host,
  mail,
  woocommerce,
  shopify,
  social,
  porting,
  weldchat,
  weldcalendar,
  weldmeet,
  welddrive,
  weldconnect,
  weldsuiteHome,
  welddata,
  weldpass,
  weldsheets,
  sheetData,
  liveBlocks,
  weldsign,
  weldpanel,
  weldmerge,
  weldforms,
  weldformsResults,
  welddocs,
  weldboard,
  weldhr,
  weldknow,
  weldads,
  assetSources,
  deskInbox2,
  deskCatalog,
  deskProblems,
  deskSipTrunks,
  deskCallTranslation,
  deskBi,
  blockEditor,
  weldapps,
  weldobjects,
  sweep,
  developer,
  weldbooksUs,
  weldbooksIn,
  weldbooksNl,
  weldbooksVatReport,
  weldbooksBr,
  weldbooksConnected,
  weldbooksContactPage,
  weldbooksAssistant,
  weldstashAssistant,
  weldknowAssistant,
  weldcommerceAssistant,
  weldbooksQuestions,
  weldbooksReceipts,
  weldbooksSales,
  weldbooksPayments,
  weldbooksPeppol,
  admin,
  partner,
  reach,
  reachEngage,
  helpdeskWidget,
  flowApprovals,
  flowGovernance,
  flowSchedule,
  flowReporting,
  flowFinance,
  flowClosing,
  flowAgile,
  flowAgileBacklog,
  flowReleases,
  flowAgileSprints,
  flowPortfolio,
  projectPortal,
  formsPortal,
  weldphotos,
  weldvpn,
  weldslides,
  weldslidesPresent,
  weldslidesFiles,
  weldbound,
  presentPortal,
  weldstashPurchasing,
  weldstashReplenishment,
  uiLibrary,
  analytics,
  weldinsights,
  platformShell,
  browserPanel,
  weldcall,
  weldagent,
  onboarding,
};
