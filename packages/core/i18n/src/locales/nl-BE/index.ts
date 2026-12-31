/**
 * Belgian Dutch (Flemish): only the texts that differ from `nl`, which fills in
 * the rest (`bundleLoaders` in `../index.ts`). A new text needs a line here only
 * when Belgium says it differently: aankoopfactuur, domiciliëring, facturatie,
 * rekeningstelsel, afpunten, loonfiche, kasticket, gsm, kredietkaart.
 */
import { common } from './common';
import { navigation } from './navigation';
import { dashboard } from './dashboard';
import { accounts } from './accounts';
import { banking } from './banking';
import { customers } from './customers';
import { companies } from './companies';
import { people } from './people';
import { settings } from './settings';
import { accounting } from './accounting';
import { weldstash } from './weldstash';
import { commerce } from './commerce';
import { crm } from './crm';
import { projects } from './projects';
import { helpdesk } from './helpdesk';
import { host } from './host';
import { weldcalendar } from './weldcalendar';
import { weldmeet } from './weldmeet';
import { weldconnect } from './weldconnect';
import { weldsuiteHome } from './weldsuiteHome';
import { welddata } from './welddata';
import { weldpass } from './weldpass';
import { weldformsResults } from './weldforms-results';
import { weldhr } from './weldhr';
import { weldapps } from './weldapps';
import { sweep } from './sweep';
import { weldbooksConnected } from './weldbooks-connected';
import { weldbooksContactPage } from './weldbooks-contact-page';
import { weldbooksAssistant } from './weldbooks-assistant';
import { weldbooksQuestions } from './weldbooks-questions';
import { weldbooksReceipts } from './weldbooks-receipts';
import { weldbooksPayments } from './weldbooks-payments';
import { reach } from './reach';
import { flowFinance } from './flow-finance';
import { weldstashPurchasing } from './weldstash-purchasing';
import { weldstashReplenishment } from './weldstash-replenishment';
import { analytics } from './analytics';
import { platformShell } from './platform-shell';
import { weldstashAssistant } from './weldstash-assistant';
import { weldcommerceAssistant } from './weldcommerce-assistant';
import { weldbooksPeppol } from './weldbooks-peppol';

export const nlBE = {
  common,
  navigation,
  dashboard,
  accounts,
  banking,
  customers,
  companies,
  people,
  settings,
  accounting,
  weldstash,
  commerce,
  crm,
  projects,
  helpdesk,
  host,
  weldcalendar,
  weldmeet,
  weldconnect,
  weldsuiteHome,
  welddata,
  weldpass,
  weldformsResults,
  weldhr,
  weldapps,
  sweep,
  weldbooksConnected,
  weldbooksContactPage,
  weldbooksAssistant,
  weldbooksQuestions,
  weldbooksReceipts,
  weldbooksPayments,
  reach,
  flowFinance,
  weldstashPurchasing,
  weldstashReplenishment,
  analytics,
  platformShell,
  weldstashAssistant,
  weldcommerceAssistant,
  weldbooksPeppol,
};
