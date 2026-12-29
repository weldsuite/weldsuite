/**
 * Every module's screenshot list, one file per module (`<module>.mjs`, a
 * default export of `moduleShot(...)` entries whose file names start with the
 * module name). `../screenshots.config.mjs` appends them to the manifest.
 */
import appAnalytics from './app-analytics.mjs'
import gettingStarted from './getting-started.mjs'
import settings from './settings.mjs'
import weldads from './weldads.mjs'
import weldagent from './weldagent.mjs'
import weldagentWork from './weldagent-work.mjs'
import weldapps from './weldapps.mjs'
import weldboard from './weldboard.mjs'
import weldbooks from './weldbooks.mjs'
import weldbound from './weldbound.mjs'
import weldcalendar from './weldcalendar.mjs'
import weldcall from './weldcall.mjs'
import weldchat from './weldchat.mjs'
import weldcommerce from './weldcommerce.mjs'
import weldconnect from './weldconnect.mjs'
import weldcrm from './weldcrm.mjs'
import welddata from './welddata.mjs'
import welddesk from './welddesk.mjs'
import welddocs from './welddocs.mjs'
import welddrive from './welddrive.mjs'
import weldflow from './weldflow.mjs'
import weldforms from './weldforms.mjs'
import weldhr from './weldhr.mjs'
import weldknow from './weldknow.mjs'
import weldmail from './weldmail.mjs'
import weldmeet from './weldmeet.mjs'
import weldmerge from './weldmerge.mjs'
import weldobjects from './weldobjects.mjs'
import weldpanel from './weldpanel.mjs'
import weldpass from './weldpass.mjs'
import weldreach from './weldreach.mjs'
import weldsheets from './weldsheets.mjs'
import weldsign from './weldsign.mjs'
import weldsocial from './weldsocial.mjs'
import weldstash from './weldstash.mjs'

export const moduleShots = [
  ...appAnalytics,
  ...gettingStarted,
  ...settings,
  ...weldads,
  ...weldagent,
  ...weldagentWork,
  ...weldapps,
  ...weldboard,
  ...weldbooks,
  ...weldbound,
  ...weldcalendar,
  ...weldcall,
  ...weldchat,
  ...weldcommerce,
  ...weldconnect,
  ...weldcrm,
  ...welddata,
  ...welddesk,
  ...welddocs,
  ...welddrive,
  ...weldflow,
  ...weldforms,
  ...weldhr,
  ...weldknow,
  ...weldmail,
  ...weldmeet,
  ...weldmerge,
  ...weldobjects,
  ...weldpanel,
  ...weldpass,
  ...weldreach,
  ...weldsheets,
  ...weldsign,
  ...weldsocial,
  ...weldstash,
]
